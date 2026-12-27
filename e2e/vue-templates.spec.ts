// Real template editing, including the interaction between keyed fields,
// the native modal drawer, preview ownership and the server's removal guard.
import type { MorphologyOverride } from "../lib/morphology-model.mts";
import { required } from "../scripts/test-assertions.mts";
import type { ApiResponse, TemplateSubmission } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { hasOwnAxes, dataAttribute, type TextControl, api, compositionKey, getEntry, holdRequests, openView, reloadApp } from "./support/app.ts";

const panel = (page: Page) => page.locator("#morphologyTablesView");
const card = (page: Page) => panel(page).locator(".morphology-table-card").first();
const field = (page: Page, name: string) => panel(page).getByRole("textbox", { name, exact: true });
const save = (page: Page) => panel(page).getByRole("button", { name: "保存", exact: true });
const stored = async (app: TestServer) => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).morphology;
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
async function open(page: Page) {
  await openView(page, "morphology-tables");
  await expect(card(page)).toBeVisible();
}
async function grid(page: Page) {
  await panel(page).getByRole("radio", { name: "表格", exact: true }).click();
  await expect(field(page, "base·A")).toBeVisible();
}

test("removing a preceding rule preserves the remaining native editor across drawer and rail", async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 375, height: 610 });
  await card(page).click();
  const dialog = page.getByRole("dialog", { name: "表格属性", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /或者/ }).click();
  const last = dialog.getByRole("textbox", { name: "同时包含" }).last();
  await expect(last).toBeFocused();
  await page.keyboard.insertText("v, adj");
  const input = await last.elementHandle();
  await dialog.getByRole("button", { name: "删除第 1 行规则" }).click();
  await expect(last).toHaveValue("v, adj");
  expect(await input.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
  await last.press("End");
  await page.keyboard.insertText(", fresh");
  await page.setViewportSize({ width: 1440, height: 850 });
  await expect(page.locator("dialog:modal")).toHaveCount(0);
  await expect(dialog).not.toBeVisible();
  const next = field(page, "同时包含");
  await expect(next).toBeFocused();
  await expect(next).toHaveValue("v, adj, fresh");
  expect(await input.evaluate((node: TextControl) => node === document.activeElement && node.selectionStart === node.value.length)).toBe(true);
  await next.press("Control+z");
  await expect(next).toHaveValue("v, adj");
  await page.setViewportSize({ width: 375, height: 610 });
  const button = panel(page).getByRole("button", { name: "属性", exact: true });
  await button.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await expect(dialog).not.toBeVisible();
});

test("inherited cells, keyboard reference picking and axis moves persist with the original coordinates", async ({ page, app }) => {
  await open(page);
  await card(page).press("Shift+F10");
  await item(page, "新建继承此表的子表").click();
  await field(page, "标题").fill("Child");
  await panel(page).getByRole("button", { name: /编辑格/ }).click();
  const second = field(page, "base·B");
  await expect(second).toHaveAttribute("placeholder", /继承.*-na/);
  await second.press("Shift+F10");
  await item(page, /设为同/).click();
  await expect(panel(page).locator(".morphology-pick-banner")).toBeVisible();
  expect(await compositionKey(second, "Escape", { keyCode: 229 })).toBe(false);
  expect(await compositionKey(second, "Enter")).toBe(false);
  await expect(panel(page).locator(".morphology-pick-banner")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  const referred = panel(page).locator(".morphology-cell-state").first();
  await expect(referred).toHaveText("= base·A");
  await expect(referred).toBeFocused();
  await field(page, "词形试算").fill("kata");
  await expect(panel(page).locator("table.morphology-table [colspan='2']").first()).toHaveText("kata");
  await panel(page).getByRole("button", { name: "编辑行列" }).click();
  const a = field(page, "第 1 列标签");
  await expect(a).toHaveValue("A");
  const original = await a.elementHandle();
  await a.press("Alt+ArrowRight");
  await expect(field(page, "第 2 列标签")).toHaveValue("A");
  expect(await original.evaluate(node => node === document.activeElement)).toBe(true);
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await expect(panel(page).locator(".morphology-dirty-status")).toHaveText("已保存");
  const tables = (await stored(app)).slots.flatMap(slot => slot.tables);
  const child = required(tables.find(table => table.title === "Child"));
  const root = required(tables.find(table => table.id === child.inheritsFrom));
  hasOwnAxes(root);
  expect(root.columns.map(column => column.label)).toEqual(["B", "A", "C", "D"]);
  expect(child.cells).toContainEqual(expect.objectContaining({
    kind: "refer", columnId: root.columns[0].id, targetColumnId: root.columns[1].id,
  }));
  await reloadApp(page);
  await open(page);
  await panel(page).locator(".morphology-table-card").filter({ hasText: "Child" }).click();
  await grid(page);
  await expect(referred).toHaveText("= base·A");
});

test("a stale assignment preview cannot supply samples or table totals for a newer draft", async ({ page }) => {
  await open(page);
  await card(page).click();
  const pending = await holdRequests(page, "POST", /\/morphology\/assignment-preview$/);
  const rule = field(page, "同时包含").first();
  await rule.fill("no-such-tag");
  await pending.reach(1);
  const old = await pending.route(0).fetch();
  type Preview = ApiResponse<"POST /api/dictionaries/:id/morphology/assignment-preview">;
  const { changedEntryCount: oldCount }: Preview = await old.json();
  expect(oldCount).toBeGreaterThan(0);
  await rule.fill("v");
  await pending.reach(2);
  const latest = await pending.route(1).fetch();
  const { changedEntryCount, sampleEntries }: Preview = await latest.json();
  expect(changedEntryCount).not.toEqual(oldCount);
  await pending.route(1).fulfill({ response: latest });
  const summary = panel(page).locator(".morphology-impact-summary");
  await expect(summary).toContainText("有 " + changedEntryCount + " 个");
  await summary.getByRole("button", { name: "查看详情" }).click();
  await pending.route(0).fulfill({ response: old });
  await expect(summary).toContainText("有 " + changedEntryCount + " 个");
  const samples = panel(page).locator(".morphology-impact-sample");
  expect(await samples.evaluateAll(nodes => nodes.map(node => node.dataset.entryId))).toEqual(sampleEntries.map(sample => sample.entryId));
  await samples.first().click();
  await expect(panel(page).locator(".morphology-trial-entry-name")).toHaveText(sampleEntries[0].lemma);
  await expect(panel(page).getByRole("combobox", { name: "搜索词条" })).toHaveValue(sampleEntries[0].lemma);
  expect(pending.count()).toBe(2);
});

test.describe("selected trial entry", () => {
  async function selectEntry(page: Page, app: TestServer) {
    const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
    const detail = await getEntry(app, id);
    await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/${id}`, {
      ...detail, tags: ["n"], definitions: detail.definitions.map(d => ({ ...d, tags: [] })),
      morphologyMode: "auto", morphologyTables: [],
    });
    await reloadApp(page);
    await open(page);
    await panel(page).getByRole("radio", { name: "选择词条" }).click();
    const input = page.locator("#morphologyTrialEntryInput");
    const name = panel(page).locator(".morphology-trial-entry-name");
    const effective = panel(page).locator(".morphology-table-card").filter({
      has: page.locator(".morphology-trial-badge").filter({ hasText: /^(同时)?生效$/ }),
    });
    await input.fill(detail.lemma);
    await expect(panel(page).locator(".morphology-trial-entry [role=option]").first()).toContainText(detail.lemma);
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(name).toHaveText(detail.lemma);
    await expect(effective).toHaveCount(1);
    const table = await dataAttribute(effective, "data-table-id");
    return { id, input, name, effective, table, example: panel(page).locator('[data-mtp-focus="form-trial"]') };
  }

  test("renaming and retagging updates the trial and the automatically filled example", async ({ page, app }) => {
    const { input, name, effective, table, example } = await selectEntry(page, app);
    await openView(page, "editor");
    await page.locator("#editEntryButton").click();
    await page.locator("#lemmaInput").fill("changedtrial");
    await page.locator("#tagsInput").fill("v");
    await page.keyboard.press("Control+s");
    await expect(page.locator("#displayLemma")).toHaveText("changedtrial");
    await open(page);
    await expect(name).toHaveText("changedtrial");
    await expect(input).toHaveValue("changedtrial");
    await expect(effective).toHaveCount(1);
    await expect(effective).not.toHaveAttribute("data-table-id", table);
    await grid(page);
    await expect(example).toHaveValue("changedtrial");
  });

  test("deleting the selected entry clears its verdicts but keeps a typed example", async ({ page, app }) => {
    const { id, input, name, effective, example } = await selectEntry(page, app);
    await grid(page);
    await example.fill("my-example");
    await panel(page).getByRole("radio", { name: "结构", exact: true }).click();
    await openView(page, "editor");
    await page.locator("#editEntryButton").click();
    await page.locator("#deleteEntryButton").click();
    const deleted = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().endsWith("/entries/" + id));
    await page.locator("#confirmAcceptButton").click();
    expect((await deleted).ok()).toBe(true);
    await expect(page.locator("#entryForm")).toBeHidden();
    await open(page);
    await expect(name).toBeHidden();
    await expect(input).toHaveValue("");
    await expect(effective).toHaveCount(0);
    await grid(page);
    await expect(example).toHaveValue("my-example");
  });
});

test.describe("server guarded removal", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 409 PUT .*\/morphology$/] });
  async function removeOverriddenRow(page: Page, app: TestServer) {
    const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
    const detail = await getEntry(app, id);
    const table = (await stored(app)).slots[0].tables[0];
    hasOwnAxes(table);
    const overrides: MorphologyOverride[] = table.rows.slice(0, 2).map(row => ({
      rowId: row.id, columnId: table.columns[0].id, kind: "form", value: "kept-" + row.label,
    }));
    await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/${id}`, {
      ...detail, morphologyMode: "manual", morphologyTables: [{ tableId: table.id, notes: "kept", overrides }],
    });
    await reloadApp(page);
    await open(page);
    await grid(page);
    await field(page, "第 2 行标签").press("Shift+F10");
    await item(page, "删除行").click();
    return { id, detail, table, overrides };
  }

  for (const dock of [false, true]) {
    test("cancel restores the drawer selection " + (dock ? "after docking" : "in place"), async ({ page, app }) => {
      const { table } = await removeOverriddenRow(page, app);
      await panel(page).getByRole("radio", { name: "结构", exact: true }).click();
      await page.setViewportSize({ width: 820, height: 750 });
      await panel(page).getByRole("button", { name: "属性", exact: true }).click();
      const drawer = page.getByRole("dialog", { name: "表格属性" });
      const title = drawer.getByRole("textbox", { name: "标题" });
      await title.press("End");
      await page.keyboard.insertText("-draft");
      await title.press("Shift+ArrowLeft");
      const original = await title.elementHandle();
      await title.press("Control+s");
      const answer = page.getByRole("dialog", { name: "删除会一并删除词条数据" });
      await expect(answer).toBeVisible();
      if (dock) await page.setViewportSize({ width: 1280, height: 800 });
      await page.keyboard.press("Escape");
      await expect(answer).toBeHidden();
      await expect(drawer).toHaveClass(dock ? /morphology-structure-rail/ : /morphology-drawer/);
      const input = panel(page).getByRole("textbox", { name: "标题" });
      await expect(input).toBeFocused();
      expect(await original.evaluate((node: TextControl) => node === document.activeElement && node.selectionEnd! - node.selectionStart! === 1)).toBe(true);
      await expect(input).toHaveValue(table.title + "-draft");
      await page.keyboard.press("Control+z");
      await expect(input).toHaveValue(table.title);
    });
  }

  test("cancelling removal retains the override and undo, accepting clears only the named row", async ({ page, app }) => {
    const { id, detail, table, overrides } = await removeOverriddenRow(page, app);
    const writes: TemplateSubmission[] = [];
    page.on("request", request => {
      if (request.method() === "PUT" && request.url().endsWith("/morphology")) writes.push(request.postDataJSON());
    });
    await save(page).click();
    const answer = page.getByRole("dialog", { name: "删除会一并删除词条数据" });
    await expect(answer).toContainText("derived");
    await expect(answer.getByRole("button", { name: "取消" })).toBeFocused();
    await expect(answer.locator("[data-entry-id='" + id + "']")).toHaveText(detail.lemma);
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Escape");
    await expect(answer).toBeHidden();
    await expect(save(page)).toBeFocused();
    await expect(panel(page).getByRole("button", { name: "撤销" })).toBeVisible();
    expect((await getEntry(app, id)).morphologyTables[0].overrides).toHaveLength(2);
    expect(writes).toHaveLength(1);
    await save(page).click();
    await answer.getByRole("button", { name: "删除并保存" }).click();
    await expect(panel(page).locator(".morphology-dirty-status")).toHaveText("已保存");
    expect(writes).toHaveLength(3);
    expect(writes.at(-1)).toMatchObject({ confirmReferenceRemoval: true, confirmedReferences: {
      targets: expect.arrayContaining([expect.objectContaining({ tableId: table.id, rowId: table.rows[1].id })]),
    } });
    expect((await getEntry(app, id)).morphologyTables).toMatchObject([{ tableId: table.id, notes: "kept", overrides: [overrides[0]] }]);
    expect(required((await stored(app)).slots[0].tables[0].rows).map(row => row.label)).toEqual(["base", "extended"]);
    await reloadApp(page);
    await expect(page.locator("#displayMorphology")).toContainText("kept-base");
    await expect(page.locator("#displayMorphology")).not.toContainText("kept-derived");
  });
});

test.describe("rejected save in the drawer", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 400 PUT .*\/morphology$|^Error: test refusal\n\s+at readResponse\b/] });
  test("failure restores the same field, selection and native undo without leaving the modal", async ({ page, app }) => {
    await open(page);
    const title = (await stored(app)).slots[0].tables[0].title;
    await page.setViewportSize({ width: 375, height: 610 });
    await card(page).click();
    const drawer = page.getByRole("dialog", { name: "表格属性" });
    const input = drawer.getByRole("textbox", { name: "标题" });
    const writes = await holdRequests<TemplateSubmission>(page, "PUT", /\/morphology$/);
    await input.press("End");
    await page.keyboard.insertText("-draft");
    const original = await input.elementHandle();
    await input.press("Shift+ArrowLeft");
    await input.press("Control+s");
    await writes.reach(1);
    await page.keyboard.press("Control+s");
    await expect(drawer.locator("[data-mtp-pane=properties]")).toHaveAttribute("inert", "");
    await writes.refuse(0);
    await expect(input).toBeFocused();
    expect(await original.evaluate((node: TextControl) => node === document.activeElement && node.selectionEnd! - node.selectionStart! === 1)).toBe(true);
    await input.press("Control+z");
    await expect(input).toHaveValue(title);
    await expect(drawer).toBeVisible();
    expect(writes.count()).toBe(1);
    expect((await stored(app)).slots[0].tables[0].title).toEqual(title);
  });
});

test("dragging a table into another slot keeps competition, rule validation and saved ordering together", async ({ page, app }) => {
  const { slots } = await stored(app);
  await open(page);
  const target = page.locator('[data-table-id="' + slots[1].tables[0].id + '"]');
  await card(page).dragTo(target);
  const shared = panel(page).locator(".morphology-slot.is-competing");
  await expect(shared.locator(".morphology-table-card")).toHaveCount(2);
  const moved = shared.locator('[data-table-id="' + slots[0].tables[0].id + '"]');
  await expect(moved).toBeFocused();
  await moved.press("Alt+ArrowLeft");
  await expect(shared.locator(".morphology-table-card").first()).toHaveAttribute("data-table-id", slots[0].tables[0].id);
  await field(page, "槽位名称").fill("N & V");
  await moved.click();
  const required = field(page, "同时包含").first();
  const exclude = field(page, "排除").first();
  await exclude.fill(await required.inputValue());
  await expect(panel(page).locator(".morphology-rule-feedback.is-error")).toContainText("同一个标签");
  await expect(panel(page).locator(".morphology-trial-output")).toContainText("试算已暂停");
  const writes = await holdRequests<TemplateSubmission>(page, "PUT", /\/morphology$/);
  await save(page).click();
  await expect(required).toBeFocused();
  expect(writes.count()).toBe(0);
  await exclude.fill("");
  await save(page).click();
  await writes.reach(1);
  await writes.pass(0);
  await expect(panel(page).locator(".morphology-dirty-status")).toHaveText("已保存");
  const updated = (await stored(app)).slots;
  expect(updated).toHaveLength(slots.length - 1);
  expect(updated[0].name).toBe("N & V");
  expect(updated[0].tables.map(table => table.id)).toEqual(slots.slice(0, 2).map(slot => slot.tables[0].id));
});

test("clicking through a new row and column writes a cell reference and preserves it on re-entry", async ({ page, app }) => {
  await open(page);
  await grid(page);
  const view = panel(page);
  await view.getByRole("button", { name: "＋ 行" }).click();
  const nextRow = field(page, "第 4 行标签");
  await expect(nextRow).toBeFocused();
  await nextRow.fill("extra");
  await view.getByRole("button", { name: "在末尾添加列" }).click();
  const nextColumn = field(page, "第 5 列标签");
  await expect(nextColumn).toBeFocused();
  await nextColumn.fill("E");
  const source = field(page, "extra·E");
  await source.click({ button: "right" });
  await item(page, /设为同/).click();
  await field(page, "base·B").click();
  const selected = view.locator(".morphology-cell-state");
  await expect(selected).toHaveText("= base·B");
  await expect(selected).toBeFocused();
  await openView(page, "docs");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator("#docsView")).toBeVisible();
  const [table] = (await stored(app)).slots[0].tables;
  hasOwnAxes(table);
  expect(table.cells).toContainEqual({
    rowId: table.rows[3].id, columnId: table.columns[4].id, kind: "refer",
    targetRowId: table.rows[0].id, targetColumnId: table.columns[1].id,
  });
  await openView(page, "morphology-tables");
  await expect(selected).toHaveText("= base·B");
  await expect(save(page)).toBeDisabled();
});

test("cross-chain inheritance requires consent and submits an exact saved-to-current coordinate map", async ({ page, app }) => {
  const { slots } = await stored(app);
  const [first, second] = slots.map(slot => slot.tables[0]);
  hasOwnAxes(first);
  hasOwnAxes(second);
  const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
  const detail = await getEntry(app, id);
  const overrides: MorphologyOverride[] = [{ rowId: first.rows[1].id, columnId: first.columns[2].id, kind: "form", value: "private" }];
  await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/${id}`, {
    ...detail, morphologyMode: "manual", morphologyTables: [{ tableId: first.id, notes: "kept", overrides }],
  });
  await reloadApp(page);
  await open(page);
  const writes = await holdRequests<TemplateSubmission>(page, "PUT", /\/morphology$/);
  await card(page).press("Shift+F10");
  await item(page, /设置父表/).click();
  const next = panel(page).locator(".morphology-parent-choice").nth(1);
  await expect(next).toContainText("跨链");
  await next.click();
  const answer = page.getByRole("dialog", { name: "跨链设置父表" });
  await answer.getByRole("button", { name: "取消" }).click();
  await expect(next).toBeFocused();
  await expect(save(page)).toBeDisabled();
  await next.click();
  await answer.getByRole("button", { name: "设置父表" }).click();
  await expect(save(page)).toBeEnabled();
  expect(writes.count()).toBe(0);
  await save(page).click();
  await writes.reach(1);
  const [changes] = writes.body(0).coordinateMappings;
  expect(changes.tableId).toBe(first.id);
  expect(changes.rowIdMap[first.rows[1].id]).toBe(second.rows[1].id);
  expect(changes.columnIdMap[first.columns[2].id]).toBe(second.columns[2].id);
  await writes.pass(0);
  await expect(panel(page).locator(".morphology-dirty-status")).toHaveText("已保存");
  expect((await stored(app)).slots[0].tables[0].inheritsFrom).toBe(second.id);
  expect((await getEntry(app, id)).morphologyTables[0]).toMatchObject({
    tableId: first.id, notes: "kept", overrides: [{
      rowId: second.rows[1].id, columnId: second.columns[2].id, kind: "form", value: "private",
    }],
  });
  expect(writes.count()).toBe(1);
});
