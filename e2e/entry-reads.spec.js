// Entry reads can outlive their selection. Stop the actual HTTP request
// and decide whether to return the response before or after navigating.
const { test, expect } = require("./support/fixtures");
const { api, getEntry, holdRequests, reloadApp } = require("./support/app");

const cards = (page) => page.locator("#entryList .entry-card");
const selected = (page) => page.locator("#entryList .entry-card.active");
const lemma = (page) => page.locator("#displayLemma");
const holdDetail = (page, id) => holdRequests(page, "GET", new RegExp(`/entries/${id}$`));

async function chooseCard(page, app, index) {
  const card = cards(page).nth(index);
  const target = await getEntry(app, await card.getAttribute("data-entry-id"));
  const reads = await holdDetail(page, target.id);
  await card.click();
  await reads.reach(1);
  return { target, reads };
}

// Wait through delivery even when the response has no visible effect.
async function deliver(page, route, respond) {
  const finished = page.waitForEvent("requestfinished", (request) => request === route.request());
  await respond();
  await finished;
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

for (const timing of ["success", "failure", "pending"]) {
  test.describe(`new draft during a detail read (${timing})`, () => {
    if (timing === "failure") test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entries\//] });

    test("cancel restores the target, reusing a success or retrying a failed read", async ({ page, app }) => {
      const { target, reads } = await chooseCard(page, app, 2);
      await page.keyboard.press("Control+Shift+Enter");
      const draft = page.locator("#lemmaInput");
      await draft.fill("unfinished");
      if (timing !== "pending") {
        await deliver(page, reads.route(0), () => timing === "success" ? reads.pass(0) : reads.fail(0));
      }
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue("unfinished");

      await page.locator("#cancelEditButton").click();
      await expect(selected(page)).toHaveAttribute("data-entry-id", target.id);
      if (timing === "failure") {
        await reads.reach(2);
        await reads.pass(1);
      }
      if (timing === "pending") await reads.pass(0);
      await expect(lemma(page)).toHaveText(target.lemma);
      await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
      expect(reads.count()).toBe(timing === "failure" ? 2 : 1);
    });
  });
}

const networkButton = (page) => page.locator("#openLexicalNetworkButton");
const detailPanel = (page) => page.locator("#entryDetailPanel");

test("a late success stays cached without replacing the newer selection", async ({ page, app }) => {
  const initial = await getEntry(app, await selected(page).getAttribute("data-entry-id"));
  await expect(lemma(page)).toHaveText(initial.lemma);
  const a = await chooseCard(page, app, 2);
  const b = await chooseCard(page, app, 4);
  const overlay = page.locator("#entryDetailUpdateOverlay");
  await expect(overlay).toBeVisible();
  await expect(lemma(page)).toHaveText(initial.lemma);
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", true);
  await expect(detailPanel(page)).toHaveAttribute("aria-busy", "true");
  await b.reads.pass(0);
  await expect(lemma(page)).toHaveText(b.target.lemma);
  await expect(overlay).toBeHidden();
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
  await deliver(page, a.reads.route(0), () => a.reads.pass(0));
  await expect(selected(page)).toHaveAttribute("data-entry-id", b.target.id);
  await expect(lemma(page)).toHaveText(b.target.lemma);
  await expect(detailPanel(page)).toHaveAttribute("aria-busy", "false");
  await cards(page).nth(2).click();
  await expect(lemma(page)).toHaveText(a.target.lemma);
  expect(a.reads.count()).toBe(1);
});

test.describe("a listed entry was removed before navigation", () => {
  test.use({ allowedConsoleErrors: [/HTTP 404 GET .*\/entries\/|Entry not found/] });

  test("a missing target restores the previous card and detail", async ({ page, app }) => {
    const initial = await getEntry(app, await selected(page).getAttribute("data-entry-id"));
    await expect(lemma(page)).toHaveText(initial.lemma);
    const previous = await holdDetail(page, initial.id);
    const { target, reads } = await chooseCard(page, app, 3);
    const url = new URL(`/api/dictionaries/${app.dictionaryId}/entries/${target.id}`, app.url);
    const deleted = await page.request.delete(url.href, { headers: { "Content-Type": "application/json" } });
    expect(deleted.status()).toBe(200);
    await reads.pass(0);
    await expect(page.locator("#toast")).toContainText("词条不存在或已被删除");
    await expect(selected(page)).toHaveAttribute("data-entry-id", initial.id);
    await expect(lemma(page)).toHaveText(initial.lemma);
    await expect(page.locator("#editEntryButton")).toBeEnabled();
    await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
    expect(previous.count()).toBe(0);
  });
});

test("a save during a detail read replaces both the visible result and the cached one", async ({ page, app }) => {
  const { target, reads } = await chooseCard(page, app, 2);
  const old = await reads.route(0).fetch();
  // Change the server's copy, then make an ordinary write from the page
  // so its next detail read sees a distinguishable version of the row.
  await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/${target.id}`,
    { ...target, notes: "fresh after save" });
  await page.keyboard.press("Control+Enter");
  const field = page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
  await field.fill("zznewentry");
  await page.keyboard.press("Control+Enter");
  await reads.reach(2);
  await reads.pass(1);
  const notes = page.locator("#displayEntryNotes");
  await expect(notes).toHaveText("fresh after save");
  await deliver(page, reads.route(0), () => reads.route(0).fulfill({ response: old }));
  await expect(notes).toHaveText("fresh after save");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await cards(page).first().click();
  await expect(lemma(page)).not.toHaveText(target.lemma);
  await page.locator(`#entryList [data-entry-id="${target.id}"]`).click();
  await expect(notes).toHaveText("fresh after save");
  expect(reads.count()).toBe(2);
});

for (const mode of ["full", "partial"]) {
  test(`the ${mode} editor shares pending summaries without refilling its inputs`, async ({ page, app }) => {
    const parent = await getEntry(app, await selected(page).getAttribute("data-entry-id"));
    const card = cards(page).nth(3);
    const target = await getEntry(app, await card.getAttribute("data-entry-id"));
    const collection = `/api/dictionaries/${app.dictionaryId}/entries`;
    await api(app, "PUT", `${collection}/${target.id}`, {
      ...target, etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
    });
    await api(app, "POST", collection, {
      lemma: "zzderived", etymology: { sources: [{ entryId: target.id, text: target.lemma }] },
    });
    const reads = await holdRequests(page, "GET", new RegExp(`/entry-relations/${target.id}$`));
    await card.click();
    await reads.reach(1);
    const full = mode === "full";
    if (full) await page.locator("#editEntryButton").click();
    else await page.locator("#displayEtymologySection").click({ button: "right" });
    const input = page.locator(full ? "#sourceEntryInput" : "#partialSourceEntryInput");
    const completion = page.waitForRequest((request) => request.url().endsWith("/source-candidates/query")
      && request.postDataJSON().q === "draftsource");
    await input.fill("draftsource");
    expect((await completion).postDataJSON()).toMatchObject({ ownerEntryId: target.id, excludeEntryIds: [parent.id] });
    await input.evaluate((field) => field.setSelectionRange(2, 6));
    const sourceCard = page.locator(full ? "#entryForm .source-reference-card" : ".inline-partial-edit-form .source-reference-card");
    await expect(sourceCard).toHaveAccessibleName(parent.lemma);
    await reads.pass(0);
    await expect(sourceCard).toHaveAttribute("data-app-tooltip-variant", "rich");
    await expect(page.locator(full ? "#fullEditDerived" : "#displayDerived")).toContainText("zzderived");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("draftsource");
    expect(await input.evaluate((field) => [field.selectionStart, field.selectionEnd])).toEqual([2, 6]);
    await sourceCard.hover();
    await expect(page.locator("#appTooltip")).toBeVisible();
    await expect(page.locator("#appTooltip")).toContainText(parent.lemma);
    expect(reads.count()).toBe(1);
    await page.keyboard.press("Control+s");
    await reads.reach(2);
    await reads.pass(1);
    await expect(page.getByRole("button", { name: "新建来源词条：draftsource" })).toBeVisible();
    await expect(page.locator("#displayDerived")).toContainText("zzderived");
  });
}

test.describe("a relation failure belongs to its dictionary version", () => {
  test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entry-relations\/|Entry relations API unavailable/] });

  test("the network, a language change and re-opening share the same result", async ({ page }) => {
    const card = cards(page).nth(2);
    const id = await card.getAttribute("data-entry-id");
    const reads = await holdRequests(page, "GET", new RegExp(`/entry-relations/${id}$`));
    await card.click();
    await reads.reach(1);
    await networkButton(page).click();
    const status = page.locator("#networkStatus");
    await expect(status).toHaveText("正在加载词汇网络");
    await reads.fail(0);
    await expect(status).toHaveText("无法加载词汇网络");
    await page.keyboard.press("Escape");
    await page.locator("#languageToggleButton").click();
    await networkButton(page).click();
    await expect(status).toHaveText("Could not load lexical network");
    expect(reads.count()).toBe(1);
  });
});

async function leaveNetworkForChild(page, app) {
  const parent = await getEntry(app, await selected(page).getAttribute("data-entry-id"));
  const { entry } = await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
    lemma: "zznetworkchild", etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
  });
  await reloadApp(page);
  await expect(lemma(page)).toHaveText(parent.lemma);
  const target = await holdDetail(page, entry.id);
  await networkButton(page).click();
  const network = page.locator("#lexicalNetworkPanel");
  const child = network.locator('.network-svg-node.derived[data-network-active="true"]')
    .filter({ has: page.locator("text", { hasText: entry.lemma }) });
  await child.focus();
  await page.keyboard.press("Enter");
  await expect(network.locator('.network-svg-node.focus[data-network-active="true"]')).toHaveAccessibleName(/^zznetworkchild/);
  await page.keyboard.press("Escape");
  await expect(network).toBeHidden();
  await target.reach(1);
  return { entry, target };
}

test("closing the network restores focus once the target can be used", async ({ page, app }) => {
  const { entry, target } = await leaveNetworkForChild(page, app);
  await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", true);
  await target.pass(0);
  await expect(lemma(page)).toHaveText(entry.lemma);
  await expect(networkButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#lexicalNetworkPanel")).toBeFocused();
  await page.locator("#closeLexicalNetworkButton").click();
  await expect(networkButton(page)).toBeFocused();
  expect(target.count()).toBe(1);
});

for (const destination of ["search", "quick entry"]) {
  test(`a delayed network destination leaves focus in ${destination}`, async ({ page, app }) => {
    const { entry, target } = await leaveNetworkForChild(page, app);
    const input = destination === "search" ? page.locator("#searchInput")
      : page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true });
    if (destination === "quick entry") await page.keyboard.press("Control+Enter");
    await input.focus();
    await deliver(page, target.route(0), () => target.pass(0));
    await expect(lemma(page)).toHaveText(entry.lemma);
    await expect(input).toBeFocused();
    await page.keyboard.type("keep");
    await expect(input).toHaveValue("keep");
  });
}

test.describe("network destination failure", () => {
  test.use({ allowedConsoleErrors: [/HTTP 500 GET .*\/entries\/|Test failure/] });

  test("the detail panel keeps focus through a failed read", async ({ page, app }) => {
    const { target } = await leaveNetworkForChild(page, app);
    await expect(detailPanel(page)).toBeFocused();
    await target.fail(0);
    await expect(lemma(page)).toHaveText("无法加载词条详情");
    await expect(detailPanel(page)).toBeFocused();
  });
});
