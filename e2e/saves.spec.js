// The docs and corpus save queues and what happens when the page is hidden or closed
// (docs/APP_SHELL_SPEC.md 5.4). Requests are held or failed with page.route() to put a save
// in flight; exit events are dispatched in the page instead of closing it, so the same handlers
// run every time. Merging a docs draft and a saved corpus item into one /autosave, and the
// fetch that replaces a refused beacon's body, are checked in scripts/check-exit-autosave.js.
const { test, expect } = require("./support/fixtures");
const { api, openView, putSettings, reloadApp } = require("./support/app");

const docsInput = (page) => page.locator("#docsMarkdownInput");
const content = (page) => page.locator("#corpusContentInput");
const editor = (page) => page.locator("#corpusEditor");
const corpusList = (page) => page.locator("#corpusItemList");
const confirmDialog = (page) => page.getByRole("dialog", { name: "确认操作" });
const failure = { status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "test_failure", message: "Test failure" } }) };
// Each failed save answers 500 and logs the error with its message.
const failureErrors = [/^HTTP 500 |Test failure/];

// Matching requests wait until the test lets each one through or fails it.
async function holdRequests(page, method, pattern) {
  const held = [];
  await page.route((url) => pattern.test(url.pathname), (route) => {
    if (route.request().method() !== method) {
      return route.fallback();
    }
    held.push(route);
  });
  return {
    count: () => held.length,
    async reach(count) {
      await expect.poll(() => held.length).toBe(count);
    },
    body: (index) => held[index].request().postDataJSON(),
    pass: (index) => held[index].continue(),
    fail: (index) => held[index].fulfill(failure),
  };
}

// Records every beacon and fetch the page sends, with the options the browser would act on, then
// sends it as usual. Setting window.refuseBeacon makes sendBeacon() return false.
async function recordSends(page) {
  await page.addInitScript(() => {
    const sent = [];
    window.recordedSends = sent;
    const pathOf = (url) => new URL(url, location.href).pathname;
    const sendBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      const entry = { via: "beacon", path: pathOf(url) };
      sent.push(entry);
      data.text().then((text) => { entry.body = JSON.parse(text); });
      return window.refuseBeacon ? false : sendBeacon(url, data);
    };
    const fetch = window.fetch.bind(window);
    window.fetch = (url, options = {}) => {
      const body = typeof options.body === "string" ? options.body : "";
      sent.push({
        via: "fetch",
        path: pathOf(url),
        method: options.method || "GET",
        keepalive: Boolean(options.keepalive),
        bytes: new Blob([body]).size,
        body: body ? JSON.parse(body) : null,
      });
      return fetch(url, options);
    };
  });
  await reloadApp(page);
}

const sendsSince = (page, start) => page.evaluate((from) => window.recordedSends.slice(from).filter((entry) => entry.method !== "GET"), start);
const sendCount = (page) => page.evaluate(() => window.recordedSends.length);
const writes = (sent) => sent.filter((entry) => entry.via === "beacon" || entry.method !== "GET");

// The event alone does not change document.visibilityState, so the page reports itself hidden
// while the event is dispatched.
async function hidePage(page, type) {
  await page.evaluate((event) => {
    if (event === "pagehide") {
      window.dispatchEvent(new Event("pagehide"));
      return;
    }
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.visibilityState;
    delete document.hidden;
  }, type);
}

// The browser shows its leave prompt only after a user gesture, and closing the page does not
// wait for it; the handler's answer is whether it cancels the event.
const promptsOnExit = (page) => page.evaluate(() => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

function corpusPath(app, suffix = "") {
  return `/api/dictionaries/${app.dictionaryId}/corpus${suffix}`;
}

async function groupItems(app, group) {
  const { items } = await api(app, "GET", `${corpusPath(app, "/items")}?group=${encodeURIComponent(group)}&limit=200`);
  return items;
}

async function openCorpus(page) {
  await openView(page, "corpus");
  await expect(corpusList(page).locator(".corpus-item-card").first()).toBeVisible();
}

const card = (page, id) => page.locator(`#corpusItemList .corpus-item-card[data-corpus-item-id="${id}"]`);

async function addGroup(app, group, names) {
  const ids = {};
  for (const name of names) {
    const { item } = await api(app, "POST", corpusPath(app, "/items"), { item: { name, group, content: `${name} text` } });
    ids[name] = item.id;
  }
  return ids;
}

test.describe("the docs save queue", () => {
  test.beforeEach(async ({ page, app }) => {
    await putSettings(app, { docsAutoSave: false });
    await reloadApp(page);
  });

  test("input typed during a save is saved after it, also when it goes back to the saved text", async ({ page, app }) => {
    await openView(page, "docs");
    const saves = await holdRequests(page, "PUT", /\/docs$/);
    const save = page.locator("#saveDocsButton");
    const savedDocs = async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown;

    await docsInput(page).fill("first input");
    await save.click();
    await saves.reach(1);
    await docsInput(page).fill("input during request");
    await save.click();
    await page.waitForTimeout(200);
    expect(saves.count(), "A save waits for the one in flight").toBe(1);
    await saves.pass(0);
    await saves.reach(2);
    expect(saves.body(1).markdown).toBe("input during request");
    await saves.pass(1);
    await expect.poll(savedDocs).toBe("input during request");
    await expect(docsInput(page)).toHaveValue("input during request");

    // Typing the saved text back while a save is in flight still differs from what that save
    // will leave on the server.
    await docsInput(page).fill("temporary");
    await save.click();
    await saves.reach(3);
    await docsInput(page).fill("input during request");
    await saves.pass(2);
    await saves.reach(4);
    expect(saves.body(3).markdown).toBe("input during request");
    await saves.pass(3);
    await expect.poll(savedDocs).toBe("input during request");
  });

  test("a save answered after switching dictionaries leaves the other dictionary's draft alone", async ({ page, app }) => {
    const second = await api(app, "POST", "/api/dictionaries", { name: "Second Dictionary" });
    await api(app, "PUT", `/api/dictionaries/${second.id}/settings`, { settings: { ...second.settings, docsAutoSave: false } });
    await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
    await reloadApp(page);
    await openView(page, "docs");
    const saves = await holdRequests(page, "PUT", /\/docs$/);

    await docsInput(page).fill("one update");
    await page.locator("#saveDocsButton").click();
    await saves.reach(1);
    await openView(page, "manager");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    const secondCard = page.locator(".dictionary-manager-card", { hasText: "Second Dictionary" });
    await secondCard.getByRole("button", { name: "设为当前" }).click();
    await expect(secondCard.locator(".current-dictionary-button")).toBeVisible();
    await openView(page, "docs");
    await docsInput(page).fill("two unsaved");

    const answered = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/docs"));
    await saves.pass(0);
    await answered;
    await page.waitForTimeout(200);
    await expect(docsInput(page)).toHaveValue("two unsaved");
    expect(saves.count(), "The old answer starts no save for the other dictionary").toBe(1);
    expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown).toBe("one update");
    expect((await api(app, "GET", `/api/dictionaries/${second.id}`)).docs.markdown).toBe("");
  });

  test.describe("when a save fails", () => {
    test.use({ allowedConsoleErrors: failureErrors });

    test("the draft stays and the next save goes through", async ({ page, app }) => {
      await openView(page, "docs");
      const saves = await holdRequests(page, "PUT", /\/docs$/);
      await docsInput(page).fill("retry me");
      await page.locator("#saveDocsButton").click();
      await saves.reach(1);
      await saves.fail(0);
      await expect(page.locator(".toast")).toContainText("保存失败");
      await expect(docsInput(page)).toHaveValue("retry me");

      await page.locator("#saveDocsButton").click();
      await saves.reach(2);
      await saves.pass(1);
      await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown).toBe("retry me");
    });
  });
});

test.describe("the corpus save queue", () => {
  test("a new item follows the current one and its group, also after a new draft is discarded", async ({ page, app }) => {
    const ids = await addGroup(app, "alpha", ["a1", "a2"]);
    await reloadApp(page);
    await openCorpus(page);
    const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
    const group = editor(page).getByRole("combobox", { name: "分组（可选）" });

    await card(page, ids.a1).click();
    await page.getByRole("button", { name: "新建语料" }).click();
    await expect(group).toHaveValue("alpha");
    await content(page).fill("discarded when starting the next one");
    await page.getByRole("button", { name: "新建语料" }).click();
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(group).toHaveValue("alpha");
    await expect(content(page)).toHaveValue("");

    // A new draft left behind is dropped with nothing written.
    await content(page).fill("discarded by leaving");
    await openView(page, "docs");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await openCorpus(page);
    await expect(content(page)).toBeHidden();
    expect(creations.count(), "Starting and discarding drafts writes nothing").toBe(0);

    await card(page, ids.a1).click();
    await page.getByRole("button", { name: "新建语料" }).click();
    await page.getByRole("button", { name: "新建语料" }).click();
    await content(page).fill("next sentence");
    await editor(page).getByRole("button", { name: "保存语料" }).click();
    await creations.reach(1);
    expect(creations.body(0).afterItemId).toBe(ids.a1);
    await creations.pass(0);
    await expect.poll(async () => (await groupItems(app, "alpha")).map((item) => item.content))
      .toEqual(["a1 text", "next sentence", "a2 text"]);
  });

  test.describe("when the first save fails", () => {
    test.use({ allowedConsoleErrors: failureErrors });

    test("the retry still creates the item, without an anchor when nothing was selected", async ({ page, app }) => {
      await openCorpus(page);
      const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
      await page.getByRole("button", { name: "新建语料" }).click();
      await content(page).fill("retry this draft");
      await editor(page).getByRole("button", { name: "保存语料" }).click();
      await creations.reach(1);
      await creations.fail(0);
      await expect(page.locator(".toast")).toContainText("保存失败");
      await expect(content(page)).toHaveValue("retry this draft");
      await expect(editor(page).getByRole("button", { name: "删除语料" })).toBeHidden();

      const created = page.waitForResponse((response) => response.request().method() === "POST"
        && /\/corpus\/items$/.test(new URL(response.url()).pathname) && response.ok());
      await editor(page).getByRole("button", { name: "保存语料" }).click();
      await creations.reach(2);
      expect(creations.body(1)).toEqual({ item: { name: "", group: "", content: "retry this draft" } });
      await creations.pass(1);
      const { item } = await (await created).json();
      await expect(card(page, item.id)).toHaveAttribute("aria-current", "true");

      await page.getByRole("button", { name: "新建语料" }).click();
      await content(page).fill("next sentence");
      await editor(page).getByRole("button", { name: "保存语料" }).click();
      await creations.reach(3);
      expect(creations.body(2).afterItemId, "The next new item follows the one just created").toBe(item.id);
      await creations.pass(2);
    });
  });
});

test.describe("with corpus auto-save", () => {
  test.beforeEach(async ({ page, app }) => {
    await putSettings(app, { corpusAutoSave: true });
    await recordSends(page);
  });

  test("exits during a first save share its request, and newer text is saved into the same field", async ({ page }) => {
    await openCorpus(page);
    const creations = await holdRequests(page, "POST", /\/corpus\/items$/);
    await page.getByRole("button", { name: "新建语料" }).click();
    const live = await content(page).elementHandle();
    const start = await sendCount(page);

    await content(page).fill("first snapshot");
    await hidePage(page, "pagehide");
    await hidePage(page, "visibilitychange");
    await creations.reach(1);
    const [create] = await sendsSince(page, start);
    expect(create).toMatchObject({ via: "fetch", method: "POST", keepalive: true, body: { item: { content: "first snapshot" } } });
    expect(await promptsOnExit(page), "A kept-alive first save of the current text needs no prompt").toBe(false);
    await page.waitForTimeout(800);
    expect(creations.count(), "Exit events and the timer share the first save").toBe(1);

    await content(page).fill("typed while creating");
    expect(await promptsOnExit(page), "Newer text needs the server ID to be saved").toBe(true);
    const updated = page.waitForResponse((response) => response.request().method() === "PUT"
      && /\/corpus\/items\/[^/]+$/.test(new URL(response.url()).pathname) && response.ok());
    await creations.pass(0);
    const { item } = await (await updated).json();
    expect(item.content).toBe("typed while creating");
    await expect(editor(page).locator(".corpus-form")).toHaveAttribute("data-corpus-item-id", item.id);
    expect(await live.evaluate((node) => node.isConnected && node === document.querySelector("#corpusContentInput")),
      "The first save keeps the field being typed in").toBe(true);
    expect(await promptsOnExit(page)).toBe(false);
  });

  test("while a group is renamed, neither the timer nor an exit sends the item", async ({ page, app }) => {
    const ids = await addGroup(app, "alpha", ["a1"]);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.a1).click();
    const renames = await holdRequests(page, "POST", /\/groups\/rename$/);
    await corpusList(page).getByRole("button", { name: "“alpha”分组操作" }).click();
    await page.getByRole("menuitem", { name: "重命名分组…" }).click();
    const dialog = page.getByRole("dialog", { name: "重命名分组" });
    await dialog.getByRole("textbox", { name: "分组名称" }).fill("gamma");
    await dialog.getByRole("button", { name: "重命名" }).click();
    await renames.reach(1);

    // The dialog keeps the page inert, so the text arrives the way a late input event would.
    const start = await sendCount(page);
    await content(page).evaluate((node) => {
      node.value = "typed during a rename";
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForTimeout(800);
    await hidePage(page, "pagehide");
    expect(writes(await sendsSince(page, start)), "Nothing sends the item with its old group").toEqual([]);

    const saved = page.waitForResponse((response) => response.request().method() === "PUT"
      && new URL(response.url()).pathname.endsWith(`/corpus/items/${ids.a1}`) && response.ok());
    await renames.pass(0);
    await saved;
    const stored = await api(app, "GET", corpusPath(app, `/items/${ids.a1}`));
    expect(stored.item).toMatchObject({ group: "gamma", content: "typed during a rename" });
  });

  test("an exit sends an edited item by /autosave and creates a new item by its own request", async ({ page, app }) => {
    await putSettings(app, { corpusAutoSave: true, docsAutoSave: true });
    const ids = await addGroup(app, "story", ["existing"]);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.existing).click();

    let start = await sendCount(page);
    await content(page).fill("edited item");
    await hidePage(page, "pagehide");
    let sent = await sendsSince(page, start);
    expect(sent.map((entry) => entry.via), "A saved item goes out with the exit request, not the save queue").toEqual(["beacon"]);
    await expect.poll(async () => (await sendsSince(page, start))[0].body).toMatchObject({
      corpusItem: { id: ids.existing, name: "existing", group: "story", content: "edited item" },
    });
    expect(sent[0].path).toBe(`/api/dictionaries/${app.dictionaryId}/autosave`);
    await expect.poll(async () => (await api(app, "GET", corpusPath(app, `/items/${ids.existing}`))).item.content).toBe("edited item");

    await page.getByRole("button", { name: "新建语料" }).click();
    start = await sendCount(page);
    await content(page).fill("new item");
    await hidePage(page, "pagehide");
    sent = await sendsSince(page, start);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ via: "fetch", method: "POST", path: corpusPath(app, "/items"), keepalive: true });
  });

  test("a first save too large to keep alive still prompts", async ({ page, app }) => {
    await openCorpus(page);
    await page.getByRole("button", { name: "新建语料" }).click();
    const start = await sendCount(page);
    await content(page).fill("x".repeat(64 * 1024));
    expect(await promptsOnExit(page)).toBe(true);
    const [create] = await sendsSince(page, start);
    expect(create).toMatchObject({ via: "fetch", method: "POST", keepalive: false });
    expect(create.bytes).toBeGreaterThan(64 * 1024);
    await expect.poll(async () => (await groupItems(app, "")).some((item) => item.content.length === 64 * 1024)).toBe(true);
  });
});

test.describe("on exit", () => {
  test.beforeEach(async ({ page }) => {
    await recordSends(page);
  });

  test("a docs draft goes out by beacon, or by a keepalive fetch when the beacon is refused", async ({ page, app }) => {
    await openView(page, "docs");
    let start = await sendCount(page);
    await docsInput(page).fill("edited docs");
    await hidePage(page, "visibilitychange");
    const [beacon] = await sendsSince(page, start);
    expect(beacon).toMatchObject({ via: "beacon", path: `/api/dictionaries/${app.dictionaryId}/autosave` });
    await expect.poll(async () => (await sendsSince(page, start))[0].body?.docs?.markdown).toBe("edited docs");
    expect(await promptsOnExit(page), "An auto-saved draft does not prompt").toBe(false);

    await page.evaluate(() => { window.refuseBeacon = true; });
    start = await sendCount(page);
    await docsInput(page).fill("edited again");
    await hidePage(page, "pagehide");
    const sent = await sendsSince(page, start);
    expect(sent.map((entry) => entry.via)).toEqual(["beacon", "fetch"]);
    expect(sent[1]).toMatchObject({ method: "POST", keepalive: true, body: { docs: { markdown: "edited again" } } });
    await expect.poll(async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).docs.markdown).toBe("edited again");
  });

  test("without auto-save, unsaved docs, morphology tables and a quick entry draft prompt", async ({ page, app }) => {
    await putSettings(app, { docsAutoSave: false });
    await reloadApp(page);
    await openView(page, "docs");
    const saved = await docsInput(page).inputValue();
    await docsInput(page).fill("edited docs");
    const start = await sendCount(page);
    await hidePage(page, "pagehide");
    expect(writes(await sendsSince(page, start)), "Without auto-save the draft stays out of the exit request").toEqual([]);
    expect(await promptsOnExit(page), "Unsaved docs prompt").toBe(true);
    await docsInput(page).fill(saved);
    expect(await promptsOnExit(page)).toBe(false);

    await openView(page, "morphology-tables");
    const view = page.locator("#morphologyTablesView");
    await view.getByRole("radio", { name: "表格" }).click();
    await view.getByRole("textbox", { name: "base·A" }).fill("{}-draft");
    expect(await promptsOnExit(page), "Unsaved morphology tables prompt").toBe(true);
    await view.getByRole("button", { name: "放弃更改" }).click();
    expect(await promptsOnExit(page)).toBe(false);

    // The entry list, where quick entry opens, is on the entry page.
    await openView(page, "editor");
    await page.getByRole("button", { name: "快速录入" }).click();
    await page.getByRole("dialog", { name: "快速录入" }).getByRole("textbox", { name: "词形", exact: true }).fill("draftword");
    expect(await promptsOnExit(page), "A quick entry draft prompts").toBe(true);
  });

  test("the prompt reads the corpus text not yet synced into the draft", async ({ page, app }) => {
    const ids = await addGroup(app, "story", ["existing"]);
    await reloadApp(page);
    await openCorpus(page);
    await card(page, ids.existing).click();
    await content(page).evaluate((node) => { node.value = "typed but not synced"; });
    expect(await promptsOnExit(page)).toBe(true);
  });
});
