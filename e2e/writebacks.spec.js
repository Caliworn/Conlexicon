// A write can finish after the page, selection or dictionary has changed.
// Delay the real SQLite receipt independently of the write.
const { test, expect } = require("./support/fixtures");
const { api, getEntry, holdRequests, openView, reloadApp } = require("./support/app");

const currentCard = (page) => page.locator("#entryList .entry-card.active");
const exported = (app) => api(app, "GET", "/api/export?dictionaryId=" + app.dictionaryId);
const workspace = (app) => api(app, "GET", "/api/dictionaries/" + app.dictionaryId);
const edit = (page) => page.getByRole("button", { name: "编辑词条" }).click();

async function startDeletion(page) {
  const request = await holdRequests(page, "DELETE", /\/entries\/[^/]+$/);
  await edit(page);
  await page.locator("#deleteEntryButton").click();
  await page.locator("#confirmAcceptButton").click();
  await request.reach(1);
  return request.route(0);
}

async function commit(route) {
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  return response;
}

async function deliver(page, route, response) {
  const finished = page.waitForEvent("requestfinished", (request) => request === route.request());
  await route.fulfill({ response });
  await finished;
  // The page can ignore a retired receipt without rendering anything.
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

async function overwrite(page, dictionary) {
  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dictionary)),
  });
  await page.getByRole("button", { name: "导入并覆盖" }).click();
  await expect(page.locator("#toast")).toContainText("数据已导入");
}

test("leaving tags waits for a new preference queued behind a display name", async ({ page, app }) => {
  await openView(page, "tags");
  const registry = await holdRequests(page, "POST", /\/tag-registry\/changes$/);
  const preference = await holdRequests(page, "PUT", /\/settings$/);
  await page.getByRole("textbox", { name: "loan 的显示名", exact: true }).fill("borrowing");
  await openView(page, "settings");
  await registry.reach(1);
  const limit = page.getByRole("textbox", { name: "标签显示上限" });
  await limit.fill("7");
  await limit.press("Enter");
  await registry.pass(0);
  await preference.reach(1);
  await expect(page.locator("#tagsView")).toBeVisible();
  await preference.pass(0);
  await expect(page.locator("#settingsView")).toBeVisible();
  expect(preference.count()).toBe(1);
  expect((await workspace(app)).settings.entryListTagDisplayLimit).toBe(7);
});

test("an overwrite ends a pending template save without unlocking the next one", async ({ page, app }) => {
  const dictionary = await exported(app);
  const imports = await holdRequests(page, "POST", /\/api\/import$/);
  const writes = await holdRequests(page, "PUT", /\/morphology$/);
  const replaced = overwrite(page, dictionary);
  await imports.reach(1);
  await openView(page, "morphology-tables");
  const view = page.locator("#morphologyTablesView");
  const grid = view.getByRole("radio", { name: "表格" });
  const cell = view.getByRole("textbox", { name: "base·B" });
  await grid.click();
  const original = await cell.inputValue();
  await cell.fill("{}-first");
  await page.keyboard.press("Control+s");
  await writes.reach(1);
  const first = await commit(writes.route(0));
  await imports.pass(0);
  await replaced;
  await grid.click();
  await expect(cell).toHaveValue(original);
  await cell.fill("{}-second");
  await page.keyboard.press("Control+s");
  await writes.reach(2);
  await deliver(page, writes.route(0), first);
  await expect(page.locator("#morphologyTablesPanel")).toHaveJSProperty("inert", true);
  await expect(cell).toHaveValue("{}-second");
  await writes.pass(1);
  await expect(page.locator("#morphologyTablesPanel")).toHaveJSProperty("inert", false);
  const [table] = (await workspace(app)).morphology.slots[0].tables;
  expect(table.cells.some((value) => value.sourceText === "{}-second")).toBe(true);
});

test("a write to a loaded inactive dictionary leaves the new editor in place", async ({ page, app }) => {
  const other = await api(app, "POST", "/api/dictionaries", { name: "Second" });
  const { entry } = await api(app, "POST", "/api/dictionaries/" + other.id + "/entries", { lemma: "second" });
  await api(app, "POST", "/api/dictionaries/" + app.dictionaryId + "/activate", {});
  await reloadApp(page);
  const old = await workspace(app);
  const route = await startDeletion(page);
  await openView(page, "manager");
  await page.locator(".dictionary-manager-card", { hasText: other.name }).locator('[data-action="activate"]').click();
  await expect(page.locator("#toast")).toContainText(other.name);
  await openView(page, "editor");
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", entry.id);
  await edit(page);
  const notes = page.locator("#notesInput");
  await notes.fill("in the second dictionary");
  await deliver(page, route, await commit(route));
  await expect(notes).toBeFocused();
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", entry.id);
  await page.keyboard.press("Control+s");
  await expect(page.locator("#displayEntryNotes")).toHaveText("in the second dictionary");
  expect((await workspace(app)).summary.entryCount).toBe(old.summary.entryCount - 1);
  await openView(page, "manager");
  await expect(page.locator(".dictionary-manager-card", { hasText: old.name }))
    .toContainText((old.summary.entryCount - 1) + " 个词条");
});

test("a late deletion refreshes counts and tags after a different write", async ({ page, app }) => {
  const before = await workspace(app);
  const route = await startDeletion(page);
  const receipt = await commit(route);
  await page.keyboard.press("Control+Enter");
  await page.locator("#quickEntryPanel").getByRole("textbox", { name: "词形", exact: true }).fill("afterdelete");
  await page.locator("#quickEntryPanel").getByRole("textbox", { name: "标签", exact: true }).fill("afterlabel");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#quickEntryRecentList")).toContainText("afterdelete");
  await page.keyboard.press("Escape");
  const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
  await deliver(page, route, receipt);
  await reads.reach(1);
  await reads.pass(0);
  await expect(page.locator("#toast")).toContainText("词条已删除");
  await expect(page.locator("#dictionaryMeta")).toContainText(before.summary.entryCount + " 个词条");
  const after = await workspace(app);
  expect(after.tagRegistry.some((row) => row.tag === "afterlabel")).toBe(true);
  expect(after.summary.entryCount).toBe(before.summary.entryCount);
});

for (const committed of [false, true]) {
  test("a delayed entry " + (committed ? "deletion receipt" : "delete request") + " keeps the next settings draft", async ({ page, app }) => {
    const before = (await workspace(app)).summary.entryCount;
    const id = await currentCard(page).getAttribute("data-entry-id");
    const route = await startDeletion(page);
    const receipt = committed ? await commit(route) : null;
    await openView(page, "settings");
    const field = page.locator("#searchHighlightInput");
    await field.uncheck();
    expect((await workspace(app)).summary.entryCount).toBe(before - Number(committed));
    await deliver(page, route, receipt ?? await commit(route));
    await expect(page.locator("#toast")).toContainText("词条已删除");
    await expect(field).not.toBeChecked();
    await openView(page, "editor");
    await expect(page.locator("#confirmDialog")).toContainText("未保存");
    await page.keyboard.press("Control+s");
    await expect(page.locator("#displayLemma")).toBeVisible();
    await expect(currentCard(page)).not.toHaveAttribute("data-entry-id", id);
    const saved = await workspace(app);
    expect(saved.settings.searchHighlight).toBe(false);
    expect(saved.summary.entryCount).toBe(before - 1);
  });
}

test("a late deletion cannot close or move a different entry edit", async ({ page, app }) => {
  const card = page.locator("#entryList .entry-card").nth(3);
  const target = await card.getAttribute("data-entry-id");
  const route = await startDeletion(page);
  const receipt = await commit(route);
  await card.click();
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", target);
  await edit(page);
  const notes = page.locator("#notesInput");
  await notes.fill("editing another entry");
  await deliver(page, route, receipt);
  await expect(page.locator("#toast")).toContainText("词条已删除");
  await expect(notes).toBeFocused();
  await expect(notes).toHaveValue("editing another entry");
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", target);
  await page.keyboard.press("Control+s");
  await expect(notes).toBeHidden();
  expect((await getEntry(app, target)).notes).toBe("editing another entry");
});

test("reimporting the same entry retires a delete from the previous dictionary instance", async ({ page, app }) => {
  const dictionary = await exported(app);
  const id = await currentCard(page).getAttribute("data-entry-id");
  const route = await startDeletion(page);
  const receipt = await commit(route);
  await overwrite(page, dictionary);
  await openView(page, "editor");
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", id);
  const counts = await page.locator("#dictionaryMeta").textContent();
  await edit(page);
  const notes = page.locator("#notesInput");
  await notes.fill("new instance");
  await deliver(page, route, receipt);
  await expect(notes).toBeFocused();
  await expect(page.locator("#dictionaryMeta")).toHaveText(counts);
  await page.keyboard.press("Control+s");
  await expect(notes).toBeHidden();
  expect((await getEntry(app, id)).notes).toBe("new instance");
});

test("overwriting a dictionary drops queued corpus moves from the previous order", async ({ page, app }) => {
  const dictionary = await exported(app);
  const moves = await holdRequests(page, "POST", /\/corpus\/items\/[^/]+\/move$/);
  await openView(page, "corpus");
  const cards = page.locator("#corpusItemList .corpus-item-card");
  const first = await cards.first().getAttribute("data-corpus-item-id");
  await cards.first().focus();
  await page.keyboard.press("Alt+ArrowDown");
  await moves.reach(1);
  const saved = await commit(moves.route(0));
  await page.keyboard.press("Alt+ArrowDown");
  await expect(cards.nth(2)).toHaveAttribute("data-corpus-item-id", first);
  await overwrite(page, dictionary);
  await deliver(page, moves.route(0), saved);
  await openView(page, "corpus");
  // The new group's overview is loaded after pending moves have settled.
  await expect(cards.first()).toHaveAttribute("data-corpus-item-id", first);
  expect(moves.count()).toBe(1);
});

test("a link lookup for deletion cannot bring a confirmation onto the next page", async ({ page }) => {
  await openView(page, "corpus");
  const first = page.locator("#corpusItemList .corpus-item-card").first();
  await first.click();
  await expect(page.locator("#corpusEditor [data-corpus-links] button").first()).toBeVisible();
  const links = await holdRequests(page, "GET", /\/corpus\/items\/[^/]+\/links$/);
  await page.getByRole("button", { name: "删除语料" }).click();
  await links.reach(1);
  await openView(page, "settings");
  const highlight = page.locator("#searchHighlightInput");
  await highlight.uncheck();
  await deliver(page, links.route(0), await commit(links.route(0)));
  await expect(page.locator("#confirmDialog")).toBeHidden();
  await expect(highlight).not.toBeChecked();
});

test("a late corpus delete cannot remove a matching draft from an overwrite", async ({ page, app }) => {
  const dictionary = await exported(app);
  const requests = await holdRequests(page, "DELETE", /\/corpus\/items\/[^/]+$/);
  await openView(page, "corpus");
  const first = page.locator("#corpusItemList .corpus-item-card").first();
  const id = await first.getAttribute("data-corpus-item-id");
  await first.click();
  await page.getByRole("button", { name: "删除语料" }).click();
  await page.locator("#confirmAcceptButton").click();
  await requests.reach(1);
  const receipt = await commit(requests.route(0));
  await overwrite(page, dictionary);
  await openView(page, "corpus");
  await page.locator('#corpusItemList [data-corpus-item-id="' + id + '"]').first().click();
  const content = page.locator("#corpusContentInput");
  await content.fill("new corpus draft");
  await deliver(page, requests.route(0), receipt);
  await expect(content).toBeFocused();
  await expect(content).toHaveValue("new corpus draft");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#toast")).toContainText("已保存");
  const result = await api(app, "GET", "/api/dictionaries/" + app.dictionaryId + "/corpus/items/" + id);
  expect(result.item.content).toBe("new corpus draft");
});
