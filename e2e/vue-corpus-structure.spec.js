// Structural writes may have committed even if the client did not receive
// the result. Inspect the same temporary SQLite dictionary independently.
const { test, expect } = require("./support/fixtures");
const { api, exitPrompt, getEntry, holdRequests, loadedCorpusCards, openView, putSettings, reloadApp, replaceFixture } = require("./support/app");

const corpus = app => "/api/dictionaries/" + app.dictionaryId + "/corpus";
const item = (app, id) => api(app, "GET", corpus(app) + "/items/" + id).then(result => result.item);
const content = page => page.locator("#corpusContentInput");
const notice = page => page.locator("#toast");
const dialog = page => page.getByRole("dialog", { name: "确认操作" });
const remove = page => page.locator("#corpusEditor").getByRole("button", { name: "删除语料" });
const card = (page, id) => loadedCorpusCards(page).and(page.locator('[data-corpus-item-id="' + id + '"]'));
const links = page => page.locator("#corpusEditor [data-corpus-links]");
const snapshot = app => api(app, "GET", "/api/export?dictionaryId=" + app.dictionaryId);

async function firstLinked(page) {
  await openView(page, "corpus");
  const first = loadedCorpusCards(page).first();
  const id = await first.getAttribute("data-corpus-item-id");
  await first.click();
  await expect(links(page).locator("[data-corpus-unlink]").first()).toBeVisible();
  return id;
}

async function commit(writes) {
  await writes.reach(1);
  const response = await writes.route(0).fetch();
  expect(response.ok()).toBe(true);
  return response.json();
}

test("unlinking the last example updates automatic forms in an already opened entry", async ({ page, app }) => {
  const table = (id, all) => ({
    id, title: id, matchRules: [{ all, none: [] }],
    rows: [{ id: id + "-row", label: "" }], columns: [{ id: id + "-col", label: "" }],
    cells: [{ rowId: id + "-row", columnId: id + "-col", kind: "rule", sourceText: "{}-" + id }],
  });
  await replaceFixture(page, app, {
    id: app.dictionaryId, name: "One example",
    corpus: { items: [{ id: "sentence", content: "still here" }] },
    morphology: { slots: [{ id: "forms", tables: [table("general", ["base"]), table("verb", ["base", "v"])] }] },
    entries: [{
      id: "word", lemma: "stem", tags: ["base"],
      definitions: [{ meaning: "act", tags: ["v"] }, { id: "linked", examples: [{ itemId: "sentence" }] }],
    }],
  });
  const forms = page.locator("#displayMorphology");
  await expect(forms).toContainText("stem-general");
  await expect(forms).toContainText("stem-verb");
  await firstLinked(page);
  const target = links(page).locator('[data-corpus-unlink="linked"]');
  await target.click();
  await dialog(page).getByRole("button", { name: "解除连接" }).click();
  await expect(target).toHaveCount(0);
  await expect(content(page)).toHaveValue("still here");
  await openView(page, "editor");
  await expect(forms.locator(".morphology-table")).toHaveCount(1);
  await expect(forms).toContainText("stem-verb");
  await expect(forms).not.toContainText("stem-general");
});

test("a delayed link check for deletion cannot bring up a confirmation over a different draft", async ({ page }) => {
  const first = await firstLinked(page);
  const reads = await holdRequests(page, "GET", new RegExp("/items/" + first + "/links$"));
  await remove(page).click();
  await reads.reach(1);
  const second = loadedCorpusCards(page).nth(1);
  await second.click();
  await content(page).fill("a different draft");
  const route = reads.route(0);
  const complete = page.waitForResponse(response => response.request() === route.request());
  await route.continue();
  await (await complete).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(dialog(page)).toBeHidden();
  await expect(content(page)).toBeFocused();
  await expect(content(page)).toHaveValue("a different draft");
  await expect(second).toHaveAttribute("aria-current", "true");
});

test.describe("recovering structural corpus writes", () => {
  test.use({ allowedConsoleErrors: [/^HTTP (?:500 (?:DELETE|POST|GET)|404 GET) \/api\/dictionaries\/[^/]+\/corpus\/(?:groups\/rename|items\/[^/]+(?:\/links\/[^/]+)?)$|^Error: Test failure\b|^Error: Missing or mismatched corpus (?:move|deletion) receipt\b/] });

  for (const failCheck of [false, true]) {
    const scenario = failCheck ? "after losing the first recheck" : "with automatic recheck";
    test("a committed rename followed by 500 keeps late edits in the new group " + scenario, async ({ page, app }) => {
      await putSettings(app, { corpusAutoSave: true });
      const row = { group: "alpha", name: "rename me", content: "unchanged" };
      const { item: created } = await api(app, "POST", corpus(app) + "/items", { item: row });
      await reloadApp(page);
      await openView(page, "corpus");
      await card(page, created.id).click();
      const renames = await holdRequests(page, "POST", /\/groups\/rename$/);
      const saves = await holdRequests(page, "PUT", /\/corpus\/items\/[^/]+$/);
      await page.getByRole("button", { name: "“alpha”分组操作" }).click();
      await page.getByRole("menuitem", { name: "重命名分组…" }).click();
      const prompt = page.getByRole("dialog", { name: "重命名分组" });
      await prompt.getByRole("textbox", { name: "分组名称" }).fill("gamma");
      await prompt.getByRole("button", { name: "重命名" }).click();
      await commit(renames);
      // Late input from before the dialog made the editor inert.
      await content(page).evaluate(node => {
        node.value = "typed during rename";
        node.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(await exitPrompt(page)).toBe(true);
      const checks = await holdRequests(page, "GET", new RegExp("/items/" + created.id + "$"));
      await renames.fail(0);
      await checks.reach(1);
      if (failCheck) {
        await checks.fail(0);
        await expect(notice(page)).toContainText("未能读取当前分组");
        await expect(prompt).toBeHidden();
        await page.evaluate(() => {
          window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
          window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        });
        expect(await exitPrompt(page)).toBe(true);
        await content(page).press("Control+s");
        await checks.reach(2);
        await content(page).press("Control+s");
        expect(saves.count()).toBe(0);
        await checks.pass(1);
      } else {
        await checks.pass(0);
      }
      if (!failCheck) await expect(notice(page)).toContainText("重命名结果未确认");
      await expect(prompt).toBeHidden();
      await expect(content(page)).toHaveValue("typed during rename");
      await saves.reach(1);
      expect(saves.body(0).item.group).toBe("gamma");
      await saves.pass(0);
      await expect.poll(() => item(app, created.id)).toMatchObject({ group: "gamma", content: "typed during rename" });
      expect(renames.count()).toBe(1);
      expect(checks.count()).toBe(failCheck ? 2 : 1);
      expect(saves.count()).toBe(1);
    });
  }

  test("an unconfirmed unlink refreshes links and linked entry examples without touching the text", async ({ page, app }) => {
    const id = await firstLinked(page);
    const unlink = links(page).locator("[data-corpus-unlink]").first();
    const definition = await unlink.getAttribute("data-corpus-unlink");
    const previous = (await api(app, "GET", corpus(app) + "/items/" + id + "/links")).links;
    const owner = previous.find(link => link.definitionId === definition);
    const text = await content(page).inputValue();
    const writes = await holdRequests(page, "DELETE", /\/links\/[^/]+$/);
    await unlink.click();
    await dialog(page).getByRole("button", { name: "解除连接" }).click();
    await commit(writes);
    await writes.fail(0);
    await expect(notice(page)).toContainText("解除连接结果未确认");
    await expect(links(page).locator("[data-corpus-unlink]")).toHaveCount(previous.length - 1);
    await expect(content(page)).toHaveValue(text);
    expect((await item(app, id)).linkCount).toBe(previous.length - 1);
    expect((await getEntry(app, owner.entryId)).definitions.find(row => row.id === definition).examples
      .some(example => example.itemId === id)).toBe(false);
    expect(writes.count()).toBe(1);
  });

  test("a committed deletion followed by 500 retires the removed editor and its cached card", async ({ page, app }) => {
    const id = await firstLinked(page);
    const writes = await holdRequests(page, "DELETE", /\/corpus\/items\/[^/]+$/);
    await remove(page).click();
    await dialog(page).getByRole("button", { name: "确认", exact: true }).click();
    await commit(writes);
    await writes.fail(0);
    await expect(notice(page)).toContainText("删除结果未确认");
    await expect(content(page)).toBeHidden();
    await expect(card(page, id)).toHaveCount(0);
    expect((await snapshot(app)).corpus.items.some(row => row.id === id)).toBe(false);
    expect(writes.count()).toBe(1);
  });

  test("a mismatched deletion receipt with the item still present keeps the unsaved draft", async ({ page, app }) => {
    await putSettings(app, { corpusAutoSave: false });
    await reloadApp(page);
    const id = await firstLinked(page);
    await content(page).fill("this must survive");
    const writes = await holdRequests(page, "DELETE", /\/corpus\/items\/[^/]+$/);
    await remove(page).click();
    await dialog(page).getByRole("button", { name: "确认", exact: true }).click();
    await writes.reach(1);
    await writes.route(0).fulfill({ json: { id: app.dictionaryId, entryIds: [] } });
    await expect(notice(page)).toContainText("删除结果未确认");
    await expect(content(page)).toHaveValue("this must survive");
    expect(await exitPrompt(page)).toBe(true);
    await content(page).press("Control+s");
    await expect(notice(page)).toContainText("已保存");
    expect((await item(app, id)).content).toBe("this must survive");
    expect(writes.count()).toBe(1);
  });

  test("a wrong-owner move reply drops further queued moves and restores the observed order", async ({ page, app }) => {
    await openView(page, "corpus");
    const cards = loadedCorpusCards(page);
    const id = await cards.first().getAttribute("data-corpus-item-id");
    const moves = await holdRequests(page, "POST", /\/items\/[^/]+\/move$/);
    await cards.first().focus();
    await page.keyboard.press("Alt+ArrowDown");
    await moves.reach(1);
    await page.keyboard.press("Alt+ArrowDown");
    await expect(cards.nth(2)).toHaveAttribute("data-corpus-item-id", id);
    const result = await commit(moves);
    await moves.route(0).fulfill({ json: { ...result, id: "dict-another" } });
    await expect(notice(page)).toContainText("移动结果未确认");
    await expect(cards.nth(1)).toHaveAttribute("data-corpus-item-id", id);
    expect((await api(app, "GET", corpus(app) + "/items/" + id)).location.index).toBe(1);
    expect(moves.count()).toBe(1);
  });
});
