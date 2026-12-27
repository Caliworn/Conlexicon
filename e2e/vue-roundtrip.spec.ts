// Start on an empty directory, reopen the same files in a new Node process,
// then restore the actual browser download to the now empty dictionary list.
import type { DictionaryExport } from "../lib/api-contract.mts";
import fs from "node:fs/promises";
import { test, expect } from "./support/fixtures.ts";
import { api, exitPrompt, openView } from "./support/app.ts";

test.use({ entryCount: 0 });

test("first dictionary, entries, examples and document survive restart and an exported JSON round trip", async ({ page, app }) => {
  // This scenario starts the real Node service three times.
  test.setTimeout(90000);
  const title = "山语 · Talar";
  const lemma = "šala";
  const pronunciation = "ʃãla";
  const gloss = "\\gla šala //\n\\glb house //\n\\glft 那间房子。 //";
  const markdown = "# 山语\n\n**šala** 和它的例句。";
  const notes = "房屋 · 二次编辑";
  const state = () => api(app, "GET", "/api/state");
  const manager = page.locator("#dictionaryManagerList .dictionary-manager-card");
  expect((await state()).dictionaries).toHaveLength(0);
  await page.locator("#emptyCreateDictionaryButton").click();
  await expect(page.locator("#dictionaryMode")).toHaveText("新建");
  await page.locator("#dictionaryNameInput").fill(title);
  await page.locator("#dictionaryLanguageInput").fill("Talar");
  await page.locator("#dictionaryForm").getByRole("button", { name: "保存配置" }).click();
  await expect(manager).toContainText(title);
  const id = (await state()).activeDictionaryId;
  expect(id).toBeTruthy();
  await openView(page, "editor");
  await expect(page.locator("#entryList")).toContainText("还没有词条");
  await page.keyboard.press("Control+Enter");
  const quick = page.locator("#quickEntryDialog");
  const fields = { "词形": lemma, "发音": pronunciation, "标签": "n", "释义 1": "房子" };
  for (const [name, value] of Object.entries(fields)) {
    await quick.getByRole("textbox", { name, exact: true }).fill(value);
  }
  await page.keyboard.press("Control+Enter");
  await quick.locator('[data-quick-entry-recent-section="session"] [data-quick-entry-open]').click();
  const displayed = page.locator("#displayLemma");
  await expect(displayed).toHaveText(lemma);
  await page.locator("#editEntryButton").click();
  await page.locator("#notesInput").fill("初稿");
  const definition = page.locator("#definitionFormList .definition-form-card").first();
  const optional = definition.locator('[data-optional-definition-field="example"]');
  if (await optional.isVisible()) await optional.click();
  await definition.locator('[data-action="write-new-example"]').click();
  await definition.locator('[data-field="example-new"]').fill(gloss);
  await page.keyboard.press("Control+s");
  await expect(page.locator("#displayEntryNotes")).toHaveText("初稿");
  await page.locator("#displayEntryNotes").click({ button: "right" });
  await page.locator('.inline-partial-edit-form [data-field="notes"]').fill(notes);
  await page.keyboard.press("Control+s");
  await expect(page.locator("#displayEntryNotes")).toHaveText(notes);
  await page.locator("#searchInput").fill(lemma);
  await expect(page.locator("#entryListStatusCount")).toHaveText("1 条结果");
  await openView(page, "analysis");
  await expect(page.locator("#analysisView .analysis-overview-primary strong").first()).toHaveText("1");
  await openView(page, "docs");
  await page.locator("#docsMarkdownInput").fill(markdown);
  await page.keyboard.press("Control+s");
  await expect(page.locator("#toast")).toContainText("已保存");
  await expect(page.locator("#docsPreview strong")).toHaveText(lemma);
  await openView(page, "manager");

  const download = page.waitForEvent("download");
  await manager.getByRole("button", { name: "导出 JSON" }).click();
  const file = await fs.readFile(await (await download).path());
  const saved: DictionaryExport = JSON.parse(file.toString("utf8"));
  expect(saved).toMatchObject({ name: title, id, docs: { markdown } });
  expect(saved.entries).toHaveLength(1);
  expect(saved.corpus.items).toHaveLength(1);
  const item = saved.corpus.items[0];
  expect(item.content).toBe(gloss);
  expect(saved.entries[0]).toMatchObject({
    lemma, pronunciation, notes, tags: ["n"], definitions: [{ meaning: "房子", examples: [{ itemId: item.id }] }],
  });

  async function reopen() {
    expect(await exitPrompt(page)).toBe(false);
    await page.goto("about:blank");
    await app.restart();
    await page.goto(app.url);
    await expect(displayed).toHaveText(lemma);
    await expect(page.locator("#displayEntryNotes")).toHaveText(notes);
    await page.locator('[data-open-example-item="' + item.id + '"]').click();
    await expect(page.locator("#corpusContentInput")).toHaveValue(gloss);
    await openView(page, "docs");
    await expect(page.locator("#docsMarkdownInput")).toHaveValue(markdown);
    const copy = await api(app, "GET", `/api/export?dictionaryId=${id}`);
    expect(copy.entries).toEqual(saved.entries);
    expect(copy.corpus).toEqual(saved.corpus);
    expect(copy.docs).toEqual(saved.docs);
    expect(copy.settings).toEqual(saved.settings);
    expect(copy.morphology).toEqual(saved.morphology);
    expect(copy.tagRegistry).toEqual(saved.tagRegistry);
  }
  await reopen();
  await openView(page, "manager");
  await page.locator("#deleteDictionaryButton").click();
  await page.getByRole("dialog", { name: "确认操作" }).getByRole("button", { name: "确认" }).click();
  await expect(manager).toHaveCount(0);
  expect((await state()).dictionaries).toHaveLength(0);
  await page.locator("#importInput").setInputFiles({ name: "talar.json", mimeType: "application/json", buffer: file });
  await expect(page.locator("#toast")).toContainText("数据已导入");
  await expect(manager).toContainText(title);
  expect((await state()).activeDictionaryId).toBe(id);
  await reopen();
});
