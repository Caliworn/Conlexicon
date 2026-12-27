import type { Locator, Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, hasOwnAxes, api, compositionKey, getEntry, reloadApp } from "./support/app.ts";

const action = (scope: Locator, key: string) => scope.locator('[data-entry-morphology-action="' + key + '"]');
const cell = (scope: Locator, label: string) => scope.getByRole("textbox", { name: label, exact: true });
const item = (page: Page) => page.locator("#entryList .entry-card.active");

async function prepare(page: Page, app: TestServer) {
  const path = `/api/dictionaries/${app.dictionaryId}` as const;
  const id = await dataAttribute(item(page), "data-entry-id");
  const detail = await getEntry(app, id);
  const { morphology } = await api(app, "GET", path);
  const table = morphology.slots[0].tables[0];
  // Two neighboring cells share a source. The visual merge must not remove
  // either coordinate from the accessibility tree.
  hasOwnAxes(table);
  const rowId = table.rows[0].id;
  const [a, b] = table.columns;
  const index = table.cells.findIndex(cell => cell.rowId === rowId && cell.columnId === b.id);
  table.cells[index] = { rowId, columnId: b.id, kind: "refer", targetRowId: rowId, targetColumnId: a.id };
  await api(app, "PUT", `${path}/morphology`, { morphology, coordinateMappings: [] });
  await api(app, "PUT", `${path}/entries/${id}`, {
    ...detail, tags: ["n"], definitions: detail.definitions.map(definition => ({ ...definition, tags: [] })),
    morphologyMode: "auto", morphologyTables: [],
  });
  await reloadApp(page);
  await expect(item(page)).toHaveAttribute("data-entry-id", id);
  await expect(page.locator("#displayMorphology .morphology-table [colspan='2']").first()).toHaveText(detail.lemma);
  const semantic = page.locator("#displayMorphology").getByRole("table").first();
  await expect(semantic.getByRole("rowheader")).toHaveCount(3);
  await expect(semantic.getByRole("columnheader")).toHaveCount(4);
  await expect(semantic.getByRole("cell", { name: detail.lemma, exact: true })).toHaveCount(2);
  return { id, table, rowId, a, b };
}
const saved = (page: Page, id: string) => page.waitForResponse(response => response.request().method() === "PUT"
  && response.url().endsWith("/entries/" + id) && response.ok());

for (const mode of ["full", "partial"]) {
  test(mode + " morphology follows, overrides and restores references without losing the source input", async ({ page, app }) => {
    const { id, rowId, table, a, b } = await prepare(page, app);
    if (mode === "full") await page.locator("#editEntryButton").click();
    else await page.locator("#displayMorphologySection").click({ button: "right" });
    const panel = page.locator(mode === "full" ? "#entryMorphologyControls" : ".partial-morphology-controls");
    await action(panel, "toggle").click();
    const source = cell(panel, "base·A");
    const follower = cell(panel, "base·B");
    await source.fill("override-test");
    await expect(source).toBeFocused();
    await expect(follower).toHaveAttribute("placeholder", "override-test");
    const node = await source.elementHandle();
    expect(await compositionKey(follower, "F10", { keyCode: 229, shiftKey: true })).toBe(false);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await follower.press("Shift+F10");
    await page.getByRole("menuitem", { name: "标为不存在" }).click();
    await expect(follower).toHaveAttribute("placeholder", "覆写为不存在");
    await follower.click({ button: "right" });
    await page.getByRole("menuitem", { name: "恢复模板结果" }).click();
    await expect(follower).toHaveAttribute("placeholder", "override-test");
    await follower.press("Shift+F10");
    await page.getByRole("menuitem", { name: "标为不存在" }).click();
    await panel.locator("[data-entry-morphology-field=notes]").fill("a note");
    await action(panel, "toggle").click();
    await action(panel, "toggle").click();
    expect(await node.evaluate(input => input.isConnected)).toBe(true);
    const written = saved(page, id);
    await source.press("Control+s");
    await written;
    const entry = await getEntry(app, id);
    expect(entry.morphologyTables).toMatchObject([{ tableId: table.id, notes: "a note", overrides: [
      { rowId, columnId: a.id, kind: "form", value: "override-test" },
      { rowId, columnId: b.id, kind: "absent" },
    ] }]);
    await reloadApp(page);
    const display = page.locator("#displayMorphology");
    await expect(display).toContainText("a note");
    await expect(display.locator(".is-overridden")).toHaveCount(2);
    await expect(display.getByRole("cell", { name: /不存在.*已覆写/ })).toHaveCount(1);
  });
}

test("a scroll already reflected in a morphology menu's position cannot immediately dismiss it", async ({ page, app }) => {
  await page.setViewportSize({ width: 1280, height: 610 });
  await prepare(page, app);
  await page.locator("#displayMorphologySection").click({ button: "right" });
  const panel = page.locator(".partial-morphology-controls");
  await action(panel, "toggle").click();
  const field = cell(panel, "base·B");
  await field.focus();
  // Focus can scroll the page synchronously but dispatch scroll after
  // Shift+F10. Put both operations in the same task to force that ordering.
  const moved = await field.evaluate(input => {
    const before = window.scrollY;
    window.scrollBy({ top: before > 12 ? -10 : 10, behavior: "instant" });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
    return window.scrollY !== before;
  });
  expect(moved).toBe(true);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const menu = page.getByRole("menu", { name: "格操作" });
  await expect(menu.getByRole("menuitem", { name: "标为不存在" })).toBeFocused();
  await page.evaluate(() => window.scrollBy({ top: window.scrollY > 12 ? -10 : 10, behavior: "instant" }));
  await expect(menu).toBeHidden();
});

test("dormant overrides survive a tag change and become explicit in the manual list", async ({ page, app }) => {
  const { id, table } = await prepare(page, app);
  await page.locator("#editEntryButton").click();
  const panel = page.locator("#entryMorphologyControls");
  await action(panel, "toggle").click();
  await cell(panel, "base·C").fill("remember-me");
  await page.locator("#tagsInput").fill("v");
  await action(panel, "toggle-dormant").click();
  await expect(panel.locator(".entry-morphology-dormant-list")).toContainText("remember-me");
  await action(panel, "delete-dormant").click();
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  await expect(panel.locator(".entry-morphology-dormant-list")).toContainText("remember-me");
  await action(panel, "toggle-mode").click();
  await expect(panel.locator("article")).toHaveCount(2);
  await action(panel, "move-up").last().click();
  await expect(panel.locator("article").first()).toHaveAttribute("data-morphology-table-id", table.id);
  const written = saved(page, id);
  await page.keyboard.press("Control+s");
  await written;
  const entry = await getEntry(app, id);
  expect(entry.morphologyMode).toBe("manual");
  expect(entry.morphologyTables[0]).toMatchObject({ tableId: table.id, overrides: [{ value: "remember-me" }] });
});
