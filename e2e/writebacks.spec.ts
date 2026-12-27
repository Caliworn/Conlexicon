// A write can finish after the page, selection or dictionary has changed.
// Delay the real SQLite receipt independently of the write.
import { required } from "../scripts/test-assertions.mts";
import type { DictionaryExport, FeatureSummaries } from "../lib/api-contract.mts";
import type { APIResponse, Page, Route } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, type TextControl, api, getEntry, holdRequests, loadedCorpusCards, openOverwritePicker, openView, reloadApp } from "./support/app.ts";

const currentCard = (page: Page) => page.locator("#entryList .entry-card.active");
const exported = (app: TestServer) => api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
const workspace = (app: TestServer) => api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
const edit = (page: Page) => page.getByRole("button", { name: "编辑词条" }).click();

async function startDeletion(page: Page) {
  const request = await holdRequests(page, "DELETE", /\/entries\/[^/]+$/);
  await edit(page);
  await page.locator("#deleteEntryButton").click();
  await page.locator("#confirmAcceptButton").click();
  await request.reach(1);
  return request.route(0);
}

async function fetchOk(route: Route) {
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  return response;
}

async function deliver(page: Page, route: Route, response?: APIResponse | null) {
  const result = response ?? await fetchOk(route);
  const finished = page.waitForEvent("requestfinished", (request) => request === route.request());
  await route.fulfill({ response: result });
  await finished;
  // The page can ignore a retired receipt without rendering anything.
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

async function overwrite(page: Page, dictionary: DictionaryExport) {
  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dictionary)),
  });
  await page.getByRole("button", { name: "导入并覆盖" }).click();
  await expect(page.locator("#toast")).toContainText("数据已导入");
}

const usageRows = async (app: TestServer) => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/tag-registry`)).tags;

test("deletion refreshes usage counts without replacing the label being edited", async ({ page, app }) => {
  const entry = await getEntry(app, await dataAttribute(currentCard(page), "data-entry-id"));
  const tag = entry.tags[0];
  const before = required((await usageRows(app)).find((row) => row.tag === tag)).entryCount;
  const route = await startDeletion(page);
  await openView(page, "tags");
  const count = page.locator('#tagManagerZones [data-tag="' + tag + '"] [data-tag-control=count]');
  await expect(count).toHaveText(String(before));
  const input = page.getByRole("textbox", { name: "loan 的显示名", exact: true });
  await input.fill("typed");
  const field = await input.elementHandle();
  await input.evaluate((node: TextControl) => node.setSelectionRange(1, 3));
  await deliver(page, route);
  await expect(count).toHaveText(String(before - 1));
  expect(await field.evaluate((node: TextControl) => [document.activeElement === node, node.selectionStart, node.selectionEnd]))
    .toEqual([true, 1, 3]);
  await page.keyboard.press("Control+z");
  await expect(input).toHaveValue("");
  await input.fill("confirmed");
  await input.press("Tab");
  await expect.poll(async () => required((await usageRows(app)).find((row) => row.tag === "loan")).displayLabel).toBe("confirmed");
});

test("a label can be committed during the usage refresh after a delayed deletion", async ({ page, app }) => {
  const route = await startDeletion(page);
  await openView(page, "tags");
  const input = page.getByRole("textbox", { name: "loan 的显示名", exact: true });
  await input.fill("kept");
  const reads = await holdRequests(page, "GET", /\/tag-registry$/);
  await deliver(page, route);
  await reads.reach(1);
  const old = await fetchOk(reads.route(0));
  const updated = page.waitForResponse((response) => response.url().endsWith("/tag-registry/changes") && response.ok());
  await input.press("Tab");
  await updated;
  await deliver(page, reads.route(0), old);
  await expect(input).toHaveValue("kept");
  expect(required((await usageRows(app)).find((row) => row.tag === "loan")).displayLabel).toBe("kept");
});

test("saving a preference before usage loads cannot publish an empty registry", async ({ page, app }) => {
  const reads = await holdRequests(page, "GET", /\/tag-registry$/);
  await reloadApp(page);
  await openView(page, "tags");
  await reads.reach(1);
  const saved = page.waitForResponse((response) => response.url().endsWith("/settings") && response.ok());
  await page.getByRole("switch", { name: "点击标签时筛选" }).uncheck();
  await saved;
  await reads.reach(2);
  await reads.pass(1);
  const expected = (await usageRows(app)).length;
  const rows = page.locator("#tagManagerZones [data-tag]");
  await expect(rows).toHaveCount(expected);
  await deliver(page, reads.route(0));
  await expect(rows).toHaveCount(expected);
  expect((await workspace(app)).settings.entryListTagFiltering).toBe(false);
});

test("a late deletion updates the dictionary card without filling the profile", async ({ page, app }) => {
  const { name, summary } = await workspace(app);
  const route = await startDeletion(page);
  await openView(page, "manager");
  const profile = page.locator("#dictionaryNameInput");
  await profile.fill("unfinished");
  await deliver(page, route);
  await expect(page.locator(".dictionary-manager-card", { hasText: name })).toContainText((summary.entryCount - 1) + " 个词条");
  await expect(profile).toBeFocused();
  await expect(profile).toHaveValue("unfinished");
});

test("a late deletion removes its corpus link while leaving text editable", async ({ page }) => {
  await openView(page, "corpus");
  await loadedCorpusCards(page).first().click();
  const link = page.locator("#corpusEditor [data-corpus-open-entry]").first();
  const id = await dataAttribute(link, "data-corpus-open-entry");
  await link.click();
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", id);
  const route = await startDeletion(page);
  await openView(page, "corpus");
  const target = page.locator('#corpusEditor [data-corpus-open-entry="' + id + '"]');
  await expect(target.first()).toBeVisible();
  const content = page.locator("#corpusContentInput");
  const before = await content.inputValue();
  await content.fill("unfinished text");
  await deliver(page, route);
  await expect(target).toHaveCount(0);
  await expect(content).toBeFocused();
  await expect(content).toHaveValue("unfinished text");
  await page.keyboard.press("Control+z");
  await expect(content).toHaveValue(before);
});

test.describe("usage refresh failures", () => {
  test.use({ allowedConsoleErrors: [/tag-registry|test failure/i] });

  test("a failed refresh and retry preserve an unsubmitted tag", async ({ page }) => {
    const route = await startDeletion(page);
    await openView(page, "tags");
    await expect(page.locator("#tagManagerZones [data-tag]").first()).toBeVisible();
    await page.getByRole("button", { name: "添加标签", exact: true }).click();
    const input = page.getByRole("textbox", { name: "添加标签" });
    await input.fill("not submitted");
    const reads = await holdRequests(page, "GET", /\/tag-registry$/);
    await deliver(page, route);
    await reads.reach(1);
    await reads.fail(0);
    const retry = page.locator("#tagManagerZones").getByRole("button", { name: "重试" });
    await expect(retry).toBeVisible();
    await expect(input).toBeFocused();
    await retry.click();
    await reads.reach(2);
    await deliver(page, reads.route(1));
    await expect(retry).toBeHidden();
    await expect(input).toHaveValue("not submitted");
  });

  test("a preference save after a failed read leaves usage retryable", async ({ page, app }) => {
    const reads = await holdRequests(page, "GET", /\/tag-registry$/);
    await reloadApp(page);
    await openView(page, "tags");
    await reads.reach(1);
    await reads.fail(0);
    const retry = page.locator("#tagManagerZones").getByRole("button", { name: "重试" });
    await expect(retry).toBeVisible();
    await page.getByRole("switch", { name: "点击标签时筛选" }).uncheck();
    await reads.reach(2);
    await reads.fail(1);
    await expect(retry).toBeVisible();
    await retry.click();
    await reads.reach(3);
    await reads.pass(2);
    await expect(page.locator("#tagManagerZones [data-tag]")).toHaveCount((await usageRows(app)).length);
    await expect(page.getByRole("switch", { name: "点击标签时筛选" })).not.toBeChecked();
  });
});

test("a late deletion refreshes the visible analysis total", async ({ page, app }) => {
  const count = (await workspace(app)).summary.entryCount;
  const route = await startDeletion(page);
  await openView(page, "analysis");
  const total = page.locator("#analysisView .analysis-overview-primary strong").first();
  await expect(total).toHaveText(String(count));
  await deliver(page, route);
  await expect(total).toHaveText(String(count - 1));
});

test("an open quality report drops links to the deleted entry", async ({ page }) => {
  await openView(page, "quality");
  const entries = page.locator("#qualityView .analysis-issue button[data-entry-id]");
  const id = await dataAttribute(entries.first(), "data-entry-id");
  await entries.first().click();
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", id);
  const route = await startDeletion(page);
  await openView(page, "quality");
  const target = page.locator('#qualityView .analysis-issue button[data-entry-id="' + id + '"]');
  await expect(target.first()).toBeVisible();
  await deliver(page, route);
  await expect(target).toHaveCount(0);
  await expect(entries.first()).toBeVisible();
  await expect(target).toHaveCount(0);
});

test("a late deletion updates morphology counts without rebuilding the trial", async ({ page }) => {
  const route = await startDeletion(page);
  await openView(page, "morphology-tables");
  const panel = page.locator("#morphologyTablesView");
  const input = panel.locator('[data-mtp-trial="tags"]');
  await expect(panel.locator(".morphology-card-count button").first()).toBeVisible();
  await input.fill("try these tags");
  const field = await input.elementHandle();
  const updated = page.waitForResponse((response) => response.url().endsWith("/analysis/features/query") && response.ok());
  await deliver(page, route);
  const { summary }: { summary: FeatureSummaries["morphologyAnalysis"] } = await (await updated).json();
  for (const { tableId, assignedEntryCount } of summary.tables) {
    const count = panel.locator('[data-table-id="' + tableId + '"] .morphology-card-count');
    await expect(count).toContainText(assignedEntryCount + " 个词条");
  }
  expect(await field.evaluate((node) => document.activeElement === node)).toBe(true);
  await expect(input).toHaveValue("try these tags");
});

test("links read before deletion cannot restore the old corpus link", async ({ page, app }) => {
  await openView(page, "corpus");
  const cards = loadedCorpusCards(page);
  const itemId = await dataAttribute(cards.first(), "data-corpus-item-id");
  await cards.first().click();
  const link = page.locator("#corpusEditor [data-corpus-open-entry]").first();
  const entryId = await dataAttribute(link, "data-corpus-open-entry");
  await link.click();
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", entryId);
  const route = await startDeletion(page);
  await openView(page, "corpus");
  await cards.nth(1).click();
  const reads = await holdRequests(page, "GET", /\/corpus\/items\/[^/]+\/links$/);
  await cards.first().click();
  await reads.reach(1);
  const old = await fetchOk(reads.route(0));
  await deliver(page, route);
  await reads.reach(2);
  await deliver(page, reads.route(1));
  await deliver(page, reads.route(0), old);
  const { links } = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/items/${itemId}/links`);
  await expect(page.locator("#corpusEditor [data-corpus-open-entry]")).toHaveCount(links.length);
  await expect(page.locator('#corpusEditor [data-corpus-open-entry="' + entryId + '"]')).toHaveCount(0);
});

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
  const confirmOverwrite = await openOverwritePicker(page);
  await openView(page, "morphology-tables");
  const view = page.locator("#morphologyTablesView");
  const grid = view.getByRole("radio", { name: "表格" });
  const cell = view.getByRole("textbox", { name: "base·B" });
  await grid.click();
  const original = await cell.inputValue();
  await cell.fill("{}-first");
  await page.keyboard.press("Control+s");
  await writes.reach(1);
  const first = await fetchOk(writes.route(0));
  await confirmOverwrite(dictionary);
  await imports.reach(1);
  await imports.pass(0);
  await expect(page.locator("#toast")).toContainText("数据已导入");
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
  expect(table.cells.some((value) => value.kind === "rule" && value.sourceText === "{}-second")).toBe(true);
});

test("a write to a loaded inactive dictionary leaves the new editor in place", async ({ page, app }) => {
  const other = await api(app, "POST", "/api/dictionaries", { name: "Second" });
  const { entry } = await api(app, "POST", `/api/dictionaries/${other.id}/entries`, { lemma: "second" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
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
  await deliver(page, route);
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
  const receipt = await fetchOk(route);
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
    const id = await dataAttribute(currentCard(page), "data-entry-id");
    const route = await startDeletion(page);
    const receipt = committed ? await fetchOk(route) : null;
    await openView(page, "settings");
    const field = page.locator("#searchHighlightInput");
    await field.uncheck();
    expect((await workspace(app)).summary.entryCount).toBe(before - Number(committed));
    await deliver(page, route, receipt);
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
  const target = await dataAttribute(card, "data-entry-id");
  const route = await startDeletion(page);
  const receipt = await fetchOk(route);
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
  const id = await dataAttribute(currentCard(page), "data-entry-id");
  const route = await startDeletion(page);
  const receipt = await fetchOk(route);
  await overwrite(page, dictionary);
  await openView(page, "editor");
  await expect(currentCard(page)).toHaveAttribute("data-entry-id", id);
  const counts = required(await page.locator("#dictionaryMeta").textContent());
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
  const cards = loadedCorpusCards(page);
  const first = await dataAttribute(cards.first(), "data-corpus-item-id");
  await cards.first().focus();
  await page.keyboard.press("Alt+ArrowDown");
  await moves.reach(1);
  const saved = await fetchOk(moves.route(0));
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
  const first = loadedCorpusCards(page).first();
  await first.click();
  await expect(page.locator("#corpusEditor [data-corpus-links] button").first()).toBeVisible();
  const links = await holdRequests(page, "GET", /\/corpus\/items\/[^/]+\/links$/);
  await page.getByRole("button", { name: "删除语料" }).click();
  await links.reach(1);
  await openView(page, "settings");
  const highlight = page.locator("#searchHighlightInput");
  await highlight.uncheck();
  await deliver(page, links.route(0));
  await expect(page.locator("#confirmDialog")).toBeHidden();
  await expect(highlight).not.toBeChecked();
});

test("a late corpus delete cannot remove a matching draft from an overwrite", async ({ page, app }) => {
  const dictionary = await exported(app);
  const requests = await holdRequests(page, "DELETE", /\/corpus\/items\/[^/]+$/);
  await openView(page, "corpus");
  const first = loadedCorpusCards(page).first();
  const id = await dataAttribute(first, "data-corpus-item-id");
  await first.click();
  await page.getByRole("button", { name: "删除语料" }).click();
  await page.locator("#confirmAcceptButton").click();
  await requests.reach(1);
  const receipt = await fetchOk(requests.route(0));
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
  const result = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/items/${id}`);
  expect(result.item.content).toBe("new corpus draft");
});
