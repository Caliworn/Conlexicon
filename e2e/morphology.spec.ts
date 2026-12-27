// The morphology tables page (docs/MORPHOLOGY_SPEC.md section 3): the assignment trial, cell
// editing with the word-form trial, row deletion with undo, new tables, the entry-count link
// and the unsaved check. The generated dictionary has one table per part of speech, each in
// its own slot, with rows base/derived/extended and columns A–D.
import { required } from "../scripts/test-assertions.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { api, hasOwnAxes, openView } from "./support/app.ts";

const view = (page: Page) => page.locator("#morphologyTablesView");
const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const cards = (page: Page) => view(page).locator(".morphology-table-card");
const rowLabels = (page: Page) => view(page).getByRole("textbox", { name: /^第 \d+ 行标签$/ });

async function savedMorphology(app: TestServer) {
  return (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).morphology;
}

async function openTables(page: Page) {
  await openView(page, "morphology-tables");
  await expect(cards(page)).toHaveCount(7);
}

async function showGrid(page: Page) {
  await view(page).getByRole("radio", { name: "表格" }).click();
  await expect(view(page).getByRole("textbox", { name: "base·A" })).toBeVisible();
}

async function save(page: Page) {
  const saved = page.waitForResponse((response) => response.request().method() === "PUT"
    && new URL(response.url()).pathname.endsWith("/morphology") && response.ok());
  await view(page).getByRole("button", { name: "保存", exact: true }).click();
  await saved;
  await expect(view(page).getByRole("button", { name: "放弃更改" })).toBeDisabled();
}

test("the assignment trial marks the tables that apply to the tags", async ({ page }) => {
  await openTables(page);
  const tags = view(page).getByPlaceholder("例如：n, 不规则");

  await tags.fill("v");
  await expect(cards(page).nth(1)).toContainText("生效");
  await expect(cards(page).nth(0)).not.toContainText("生效");

  // The verb table excludes nouns, so with both tags only the noun table applies.
  await tags.fill("n, v");
  await expect(cards(page).nth(0)).toContainText("生效");
  await expect(cards(page).nth(1)).not.toContainText("生效");
});

test("a cell edit shows in the word-form trial and saves", async ({ page, app }) => {
  await openTables(page);
  await showGrid(page);
  await view(page).getByPlaceholder("输入示例词形").fill("kat");
  const result = view(page).locator("table.morphology-table").first();
  await expect(result).toContainText("kat-na");

  await view(page).getByRole("textbox", { name: "base·B" }).fill("{}-xo");
  await expect(result).toContainText("kat-xo");
  await expect(result).not.toContainText("kat-na");

  await save(page);
  const [table] = (await savedMorphology(app)).slots[0].tables;
  hasOwnAxes(table);
  const baseRow = required(table.rows.find((row) => row.label === "base")).id;
  const columnB = required(table.columns.find((column) => column.label === "B")).id;
  const saved = table.cells.find((cell) => cell.rowId === baseRow && cell.columnId === columnB);
  if (saved?.kind !== "rule") throw new Error("Expected the saved base·B rule");
  expect(saved.sourceText).toBe("{}-xo");
});

test("a deleted row comes back with undo, and discard drops the draft", async ({ page, app }) => {
  const before = await savedMorphology(app);
  await openTables(page);
  await showGrid(page);
  await expect(rowLabels(page)).toHaveCount(3);

  await view(page).getByRole("button", { name: "derived 操作", exact: true }).click();
  await page.getByRole("menuitem", { name: "删除行" }).click();
  await expect(rowLabels(page)).toHaveCount(2);
  const undo = view(page).getByRole("button", { name: "撤销" });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(rowLabels(page)).toHaveCount(3);
  await expect(rowLabels(page).nth(1)).toHaveValue("derived");

  await view(page).getByRole("button", { name: "＋ 行" }).click();
  await expect(rowLabels(page)).toHaveCount(4);
  await expect(rowLabels(page).nth(3)).toBeFocused();
  await view(page).getByRole("button", { name: "放弃更改" }).click();
  await expect(rowLabels(page)).toHaveCount(3);
  await expect(view(page).getByRole("button", { name: "放弃更改" })).toBeDisabled();
  expect(await savedMorphology(app)).toEqual(before);
});

test("a new table gets its own slot and is saved with its title", async ({ page, app }) => {
  await openTables(page);
  await view(page).getByRole("button", { name: "新建表格" }).click();
  await expect(cards(page)).toHaveCount(8);
  const title = view(page).getByRole("textbox", { name: "标题" });
  await expect(title).toBeFocused();
  await page.keyboard.type("Fresh table");
  await expect(cards(page).last()).toContainText("Fresh table");

  await save(page);
  const { slots } = await savedMorphology(app);
  expect(slots).toHaveLength(8);
  expect(required(slots.at(-1)).tables.map((table) => table.title)).toEqual(["Fresh table"]);
});

test("a table's entry count opens its entries in the list", async ({ page }) => {
  await openTables(page);
  const count = cards(page).first().getByRole("button", { name: /^\d+ 个词条$/ });
  const total = Number(required(required(await count.textContent()).match(/\d+/))[0]);
  await count.click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#activeFilterLabel")).toBeVisible();
  await expect(page.locator("#entryListStatusCount")).toHaveText(new RegExp(`(^|\\D)${total}(\\D|$)`));
});

test("leaving with an unsaved draft asks first", async ({ page, app }) => {
  const before = await savedMorphology(app);
  await openTables(page);
  await showGrid(page);
  await view(page).getByRole("textbox", { name: "base·A" }).fill("{}-draft");

  await openView(page, "editor");
  await expect(confirmDialog(page)).toContainText("形态表格中有未保存的更改。");
  await confirmDialog(page).getByRole("button", { name: "取消" }).click();
  await expect(view(page)).toHaveClass(/\bactive\b/);
  await expect(view(page).getByRole("textbox", { name: "base·A" })).toHaveValue("{}-draft");

  await openView(page, "editor");
  await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  expect(await savedMorphology(app)).toEqual(before);
  await openView(page, "morphology-tables");
  await expect(view(page).getByRole("textbox", { name: "base·A" })).toHaveValue("{}");
});

// The entry count opens a filter, which leaves the page through the same unsaved check as the
// navigation (docs/APP_SHELL_SPEC.md, page interface).
test("a table's entry count with an unsaved draft asks first", async ({ page, app }) => {
  const before = await savedMorphology(app);
  await openTables(page);
  await showGrid(page);
  await view(page).getByRole("textbox", { name: "base·A" }).fill("{}-draft");
  await view(page).getByRole("radio", { name: "结构" }).click();
  const count = cards(page).first().getByRole("button", { name: /^\d+ 个词条$/ });

  await count.click();
  await expect(confirmDialog(page)).toContainText("形态表格中有未保存的更改。");
  await confirmDialog(page).getByRole("button", { name: "取消" }).click();
  await expect(view(page)).toHaveClass(/\bactive\b/);
  await expect(page.locator("#activeFilterLabel")).toBeHidden();
  await showGrid(page);
  await expect(view(page).getByRole("textbox", { name: "base·A" })).toHaveValue("{}-draft");
  await view(page).getByRole("radio", { name: "结构" }).click();

  await count.click();
  await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#activeFilterLabel")).toBeVisible();
  expect(await savedMorphology(app)).toEqual(before);
});
