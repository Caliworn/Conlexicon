// Corrupt only the reply to a real SQLite commit. A successful status is
// insufficient to identify the edited row, the source owner, or new examples.
import { omitField, required } from "../scripts/test-assertions.mts";
import type { CreateSourceResponse, EntryWriteResponse } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { type HeldRequests, dataAttribute, type TextControl, api, exitPrompt, getEntry, holdRequests, openView } from "./support/app.ts";

const notice = (page: Page) => page.locator("#toast");
const dialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const form = (page: Page) => page.locator("#entryForm");
const selectedId = (page: Page) => dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
const savedDictionary = (app: TestServer) => api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);

async function corrupt<Receipt extends EntryWriteResponse = EntryWriteResponse>(writes: HeldRequests, damage: (json: Receipt) => void) {
  await writes.reach(1);
  const route = writes.route(0);
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  const json: Receipt = await response.json();
  damage(json);
  await route.fulfill({ response, json });
}

test.describe("entry receipt ownership", () => {
  test.use({ allowedConsoleErrors: [/^Error: Missing or mismatched entry (save|deletion) receipt\b/] });

  const defects: [string, (json: EntryWriteResponse) => void][] = [
    ["another entry ID", json => { json.entry.id = "entry-incorrect-target"; }],
    ["no row version", json => { omitField(json.entry, "updatedAt"); }],
    ["no counts", json => { omitField(json, "summary"); }],
  ];
  for (const [failure, damage] of defects) {
    test("a reply with " + failure + " cannot release the first destination or replace a draft", async ({ page, app }) => {
      const id = await selectedId(page);
      const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
      await page.locator("#editEntryButton").click();
      const notes = page.locator("#notesInput");
      await notes.fill("the only submission");
      await notes.evaluate((node: TextControl) => node.setSelectionRange(2, 6));
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await openView(page, "tags");
      await corrupt(writes, damage);
      await expect(notice(page)).toContainText("保存结果未确认");
      await expect(form(page)).toBeVisible();
      await expect(notes).toHaveValue("the only submission");
      expect(await notes.evaluate((node: TextControl) => [node.selectionStart, node.selectionEnd])).toEqual([2, 6]);
      expect(await selectedId(page)).toBe(id);
      expect(await exitPrompt(page)).toBe(true);
      await openView(page, "docs");
      await expect(dialog(page)).toContainText("保存结果未确认");
      await dialog(page).getByRole("button", { name: "放弃更改" }).click();
      await expect(page.locator("#docsView")).toBeVisible();
      expect(writes.count()).toBe(1);
      expect((await getEntry(app, id)).notes).toBe("the only submission");
      await openView(page, "editor");
      await expect(page.locator("#displayEntryNotes")).toHaveText("the only submission");
    });
  }

  test("a source response must include the owner and the new binding", async ({ page, app }) => {
    const owner = await selectedId(page);
    await page.locator("#editEntryButton").click();
    await page.locator("#sourceEntryInput").fill("singlebinding");
    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "新建来源词条：singlebinding" }).click();
    const writes = await holdRequests(page, "POST", /\/entries\/create-source$/);
    await expect(page.locator("#lemmaInput")).toHaveValue("singlebinding");
    await page.keyboard.press("Control+s");
    await corrupt<CreateSourceResponse>(writes, json => { json.ownerEntry.etymology.sources = []; });
    await expect(notice(page)).toContainText("重复创建词条");
    await expect(page.locator("#lemmaInput")).toHaveValue("singlebinding");
    await page.keyboard.press("Control+s");
    await expect(dialog(page)).toContainText("重复创建词条");
    await page.keyboard.press("Escape");
    const dictionary = await savedDictionary(app);
    const created = dictionary.entries.filter(row => row.lemma === "singlebinding");
    expect(created).toHaveLength(1);
    expect((await getEntry(app, owner)).etymology.sources.some(source => source.entryId === created[0].id)).toBe(true);
    expect(writes.count()).toBe(1);
  });

  test("a newly created example needs a concrete saved corpus ID before leaving", async ({ page, app }) => {
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await page.locator('#entryDisplay [data-edit-section="definitions"]').click({ button: "right" });
    const row = page.locator(".definition-form-card:visible").first();
    const optional = row.locator('[data-optional-definition-field="example"]');
    if (await optional.isVisible()) await optional.click();
    await row.locator('[data-action="write-new-example"]').click();
    const input = row.locator('[data-field="example-new"]');
    await input.fill("a single example with a lost ID");
    await page.keyboard.press("Control+s");
    await corrupt(writes, json => { omitField(required(json.entry.definitions[0].examples.at(-1)), "itemId"); });
    await expect(notice(page)).toContainText("可能重复创建语料");
    await expect(input).toHaveValue("a single example with a lost ID");
    await page.keyboard.press("Control+s");
    await expect(dialog(page)).toContainText("可能重复创建语料");
    await page.keyboard.press("Escape");
    await expect(input).toBeFocused();
    expect((await savedDictionary(app)).corpus.items.filter(row => row.content === "a single example with a lost ID")).toHaveLength(1);
    expect(writes.count()).toBe(1);
  });
});

test("quick entry requires the submitted row version before clearing the live field", async ({ page, app }) => {
  const writes = await holdRequests(page, "POST", /\/entries$/);
  await page.keyboard.press("Control+Enter");
  const quick = page.getByRole("dialog", { name: "快速录入" });
  const lemma = quick.getByRole("textbox", { name: "词形", exact: true });
  await lemma.fill("singlecreation");
  await page.keyboard.press("Control+s");
  await corrupt(writes, json => { omitField(json.entry, "updatedAt"); });
  await expect(page.locator("#quickEntryMessage")).toContainText("保存结果未确认");
  await expect(lemma).toHaveValue("singlecreation");
  expect(await exitPrompt(page)).toBe(true);
  await page.keyboard.press("Control+s");
  await expect(dialog(page)).toContainText("重复创建词条");
  await page.keyboard.press("Escape");
  expect((await savedDictionary(app)).entries.filter(entry => entry.lemma === "singlecreation")).toHaveLength(1);
  expect(writes.count()).toBe(1);
});
