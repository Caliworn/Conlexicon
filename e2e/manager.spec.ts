// The dictionary manager: create, configure, switch, delete, export and import dictionaries.
// The dictionary list is read back through /api/state.
import type { DictionaryExport } from "../lib/api-contract.mts";
import { omitField, record, required } from "../scripts/test-assertions.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, exitPrompt, holdRequests, openOverwritePicker, openView, putPreferences, reloadApp } from "./support/app.ts";

const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const toast = (page: Page, text: string) => page.locator(".toast").filter({ hasText: text });
const cards = (page: Page) => page.locator("#dictionaryManagerList .dictionary-manager-card");
const cardFor = (page: Page, name: string) => cards(page).filter({ has: page.locator("strong", { hasText: new RegExp(`^${name}$`) }) });
const shownName = (page: Page) => page.locator("#tagsView [data-active-dictionary-name]");

function state(app: TestServer) {
  return api(app, "GET", "/api/state");
}

async function createDictionary(page: Page, name: string) {
  await page.getByRole("button", { name: "新建词典" }).click();
  await expect(page.locator("#dictionaryMode")).toHaveText("新建");
  await page.locator("#dictionaryNameInput").fill(name);
  await page.locator("#dictionaryLanguageInput").fill("Testish");
  await page.locator("#dictionaryDescriptionInput").fill("made by a test");
  const created = page.waitForResponse((response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === "/api/dictionaries" && response.ok());
  await page.locator("#dictionaryForm").getByRole("button", { name: "保存配置" }).click();
  await created;
  await expect(toast(page, "词典已创建")).toBeVisible();
}

test("a new dictionary becomes current, and the old one can be made current again", async ({ page, app }) => {
  const original = (await state(app)).dictionaries[0].name;
  await openView(page, "manager");
  await createDictionary(page, "Second Dictionary");

  const after = await state(app);
  const created = required(after.dictionaries.find((item) => item.name === "Second Dictionary"));
  expect(created).toMatchObject({ language: "Testish", description: "made by a test" });
  expect(after.activeDictionaryId).toBe(created.id);
  await expect(cardFor(page, "Second Dictionary").getByRole("button", { name: "当前" })).toBeDisabled();

  await openView(page, "editor");
  await expect(page.locator("#entryList")).toContainText("还没有词条");
  await openView(page, "tags");
  await expect(shownName(page)).toHaveText("Second Dictionary");

  await openView(page, "manager");
  await cardFor(page, original).getByRole("button", { name: "设为当前" }).click();
  await expect(cardFor(page, original).getByRole("button", { name: "当前" })).toBeVisible();
  expect((await state(app)).activeDictionaryId).toBe(app.dictionaryId);
  await openView(page, "editor");
  await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
});

test("the configuration saves the name, and an empty name is refused", async ({ page, app }) => {
  await openView(page, "manager");
  await expect(page.locator("#dictionaryMode")).toHaveText("配置");
  let writes = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/meta")) writes += 1;
  });

  // The name field is required, so the browser's own validation stops the submit.
  await page.locator("#dictionaryNameInput").fill("");
  await page.locator("#dictionaryForm").getByRole("button", { name: "保存配置" }).click();
  await expect(page.locator("#dictionaryNameInput")).toHaveJSProperty("validity.valueMissing", true);
  await expect(page.locator("#dictionaryNameInput")).toBeFocused();
  expect(writes).toBe(0);

  await page.locator("#dictionaryNameInput").fill("Renamed Dictionary");
  const saved = page.waitForResponse((response) => response.url().endsWith("/meta") && response.ok());
  await page.locator("#dictionaryForm").getByRole("button", { name: "保存配置" }).click();
  await saved;
  await expect(toast(page, "词典配置已保存")).toBeVisible();
  await expect(cardFor(page, "Renamed Dictionary")).toHaveCount(1);
  expect(required((await state(app)).dictionaries.find((item) => item.id === app.dictionaryId)).name).toBe("Renamed Dictionary");
  await openView(page, "tags");
  await expect(shownName(page)).toHaveText("Renamed Dictionary");
});

test("a dictionary is deleted after confirming", async ({ page, app }) => {
  await openView(page, "manager");
  await createDictionary(page, "Doomed Dictionary");
  const created = required((await state(app)).dictionaries.find((item) => item.name === "Doomed Dictionary"));

  await cardFor(page, "Doomed Dictionary").getByRole("button", { name: "配置" }).click();
  await page.getByRole("button", { name: "删除词典" }).click();
  await expect(confirmDialog(page)).toContainText("删除词典 “Doomed Dictionary” 及其中 0 个词条?");
  await confirmDialog(page).getByRole("button", { name: "取消" }).click();
  expect((await state(app)).dictionaries.map((item) => item.id)).toContain(created.id);

  await page.getByRole("button", { name: "删除词典" }).click();
  await confirmDialog(page).getByRole("button", { name: "确认" }).click();
  await expect(toast(page, "词典已删除")).toBeVisible();
  await expect(cardFor(page, "Doomed Dictionary")).toHaveCount(0);
  expect((await state(app)).dictionaries.map((item) => item.id)).not.toContain(created.id);
});

test("exporting with unsaved configuration downloads without an exit prompt", async ({ page }) => {
  const prompts: string[] = [];
  page.on("dialog", async (prompt) => {
    prompts.push(prompt.type());
    await prompt.accept();
  });
  await openView(page, "manager");
  await page.locator("#dictionaryNameInput").fill("Unsaved name");
  expect(await exitPrompt(page)).toBe(true);
  const downloading = page.waitForEvent("download");
  await cards(page).first().getByRole("button", { name: "导出 JSON" }).click();
  await downloading;
  expect(prompts).toEqual([]);
  await expect(page.locator("#dictionaryNameInput")).toHaveValue("Unsaved name");
});

test("an exported dictionary imports as a new one or over the old one", async ({ page, app }, testInfo) => {
  const original = (await state(app)).dictionaries[0];
  await openView(page, "manager");

  const downloading = page.waitForEvent("download");
  await cardFor(page, original.name).getByRole("button", { name: "导出 JSON" }).click();
  const download = await downloading;
  const exported: DictionaryExport | { dictionaries: DictionaryExport[] } = JSON.parse(await fs.readFile(await download.path(), "utf8"));
  const dictionary = "dictionaries" in exported ? exported.dictionaries[0] : exported;
  expect(dictionary.entries).toHaveLength(original.summary.entryCount);

  // Overwriting asks first; cancel imports nothing.
  const file = testInfo.outputPath("export.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  dictionary.name = "Imported Over";
  await fs.writeFile(file, JSON.stringify(exported));
  await page.locator("#importInput").setInputFiles(file);
  const overwrite = page.getByRole("dialog", { name: "词典 ID 已存在" });
  await expect(overwrite).toContainText("导入“Imported Over”将覆盖现有词典及其全部数据。");
  await overwrite.getByRole("button", { name: "取消" }).click();
  expect((await state(app)).dictionaries.map((item) => item.name)).toEqual([original.name]);

  await page.locator("#importInput").setInputFiles(file);
  await overwrite.getByRole("button", { name: "导入并覆盖" }).click();
  await expect(toast(page, "数据已导入")).toBeVisible();
  expect((await state(app)).dictionaries.map((item) => item.name)).toEqual(["Imported Over"]);

  // Without an ID the import is a new dictionary.
  omitField(dictionary, "id");
  dictionary.name = "Imported Copy";
  await fs.writeFile(file, JSON.stringify(exported));
  await page.locator("#importInput").setInputFiles(file);
  await expect(toast(page, "数据已导入")).toBeVisible();
  await expect(cardFor(page, "Imported Copy")).toHaveCount(1);
  const copy = required((await state(app)).dictionaries.find((item) => item.name === "Imported Copy"));
  expect(copy.id).not.toBe(original.id);
  expect(copy.summary.entryCount).toBe(original.summary.entryCount);
});

test.describe("an existing file with another dictionary ID", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 409 POST \/api\/import$|existing file does not match the dictionary ID/] });

  test("a file conflict refuses even explicit overwrite and leaves the manager usable", async ({ page, app }) => {
    const before = await state(app);
    const directory = path.join(app.dataDir, "dictionaries");
    const id = "dict-misnamed";
    const file = path.join(directory, id + ".sqlite");
    // A renamed copy reproduces the same mismatch on every filesystem.
    await fs.copyFile(path.join(directory, app.dictionaryId + ".sqlite"), file, fs.constants.COPYFILE_EXCL);
    const contents = await fs.readFile(file);
    const data = { id, name: "Do not replace" };
    const response = await page.request.post(app.url + "/api/import?overwrite=true", { data });
    expect(response.status()).toBe(409);
    expect(record(record(await response.json()).error).code).toBe("dictionary_file_conflict");
    const upload = () => page.locator("#importInput").setInputFiles({
      name: "import.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
    });
    await openView(page, "manager");
    await upload();
    await expect(toast(page, "导入失败：无法确认现有文件属于这本词典")).toBeVisible();
    await expect(page.locator("#dictionaryNameInput")).toBeEditable();
    await page.locator("#languageToggleButton").click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.setViewportSize({ width: 320, height: 568 });
    await upload();
    const warning = toast(page, "Import failed: The existing file could not be matched to this dictionary");
    await expect(warning).toBeInViewport({ ratio: 1 });
    expect(await warning.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await state(app)).toMatchObject({ activeDictionaryId: before.activeDictionaryId, dictionaries: before.dictionaries });
    expect((await fs.readFile(file)).equals(contents)).toBe(true);
  });
});

test("a non-string ID cannot select an overwrite target and can be imported as a new dictionary", async ({ page, app }) => {
  const before = await state(app);
  const original = before.dictionaries[0];
  const imported = { id: [original.id], name: "Recovered", docs: { markdown: "Recovered text" } };
  const upload = () => page.locator("#importInput").setInputFiles({
    name: "invalid-id.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(imported)),
  });
  await openView(page, "manager");
  await upload();
  const dialog = page.getByRole("dialog", { name: "词典 ID 格式无效" });
  await dialog.getByRole("button", { name: "取消" }).click();
  expect(await state(app)).toEqual(before);
  await upload();
  const sending = page.waitForRequest(request => request.url().includes("/api/import"));
  await dialog.getByRole("button", { name: "重新生成 ID 并导入" }).click();
  const query = new URL((await sending).url()).searchParams;
  expect(query.get("regenerateId")).toBe("true");
  expect(query.has("overwrite")).toBe(false);
  await expect(cardFor(page, "Recovered")).toBeVisible();
  const after = await state(app);
  expect(after.activeDictionaryId).not.toBe(original.id);
  expect(after.dictionaries).toHaveLength(2);
  expect(after.dictionaries.find(row => row.id === original.id)).toEqual(original);
  expect((await api(app, "GET", `/api/dictionaries/${after.activeDictionaryId}`)).docs.markdown).toBe("Recovered text");
});

test("a legacy export without an active ID offers the first dictionary for confirmation", async ({ page, app }) => {
  const original = (await state(app)).dictionaries[0];
  const payload = { dictionaries: [{ id: original.id, name: "First" }, { name: "Second" }] };
  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "bundle.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(payload)),
  });
  const dialog = page.getByRole("dialog", { name: "词典 ID 已存在" });
  await expect(dialog).toContainText("First");
  await dialog.getByRole("button", { name: "取消" }).click();
  expect((await state(app)).dictionaries).toEqual([original]);
});

test("a narrow confirmation keeps long warnings readable and the actions in the focus loop", async ({ page, app }) => {
  await putPreferences(app, { uiLanguage: "en" });
  await reloadApp(page);
  await openView(page, "manager");
  const original = (await state(app)).dictionaries[0];
  const upload = (id: string | string[], name: string) => page.locator("#importInput").setInputFiles({
    name: "test.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ id, name })),
  });
  const dialog = page.locator("#confirmDialog .confirm-panel");
  const message = dialog.locator("#confirmDialogMessage");
  const confirm = dialog.locator("#confirmAcceptButton");
  const cancel = dialog.locator("#confirmCancelButton");
  await page.setViewportSize({ width: 320, height: 568 });
  await upload([app.dictionaryId], "Copy");
  await expect(confirm).toBeFocused();
  expect(await confirm.evaluate(button => button.scrollWidth - button.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");

  const longName = "LongDictionaryName".repeat(12);
  await upload(original.id, longName);
  await expect(confirm).toBeFocused();
  await expect(message).toHaveAttribute("tabindex", "0");
  await expect(message).toHaveAttribute("data-fade-bottom", "");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(message).toBeFocused();
  await page.keyboard.press("End");
  await expect.poll(() => message.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);
  await expect(message).toHaveAttribute("data-fade-top", "");
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await upload(original.id, longName);
  await expect(confirm).toBeFocused();
  expect(await message.evaluate(el => el.scrollTop)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(message).not.toHaveAttribute("tabindex", "0");
  await cancel.click();
  expect((await state(app)).dictionaries).toEqual([original]);
});

test("overwriting the same ID and timestamp replaces the editing baseline, settings and pending relations", async ({ page, app }) => {
  // The fixture only waits for the list. Leave that document before routing
  // so its initial relation request cannot be counted and then cancelled.
  await page.goto("about:blank");
  const relations = await holdRequests(page, "GET", /\/entry-relations\/[^/]+$/);
  await page.goto(app.url);
  const selected = page.locator("#entryList .entry-card.active");
  await relations.reach(1);
  const previous = await relations.route(0).fetch();
  const entryId = await dataAttribute(selected, "data-entry-id");
  const dictionary = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  const replacement = required(dictionary.entries.find((entry) => entry.id === entryId));
  replacement.notes = "From the replacement dictionary";
  replacement.etymology.sources = [{ entryId: "", text: "neworigin" }];
  dictionary.settings.allowEmptyPronunciation = false;

  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dictionary)),
  });
  await page.getByRole("button", { name: "导入并覆盖" }).click();
  await expect(toast(page, "数据已导入")).toBeVisible();
  expect((await state(app)).dictionaries[0].updatedAt).toBe(dictionary.updatedAt);
  await openView(page, "editor");
  await expect(selected).toHaveAttribute("data-entry-id", entryId);
  await expect(page.locator("#displayEntryNotes")).toHaveText(replacement.notes);
  await relations.reach(2);
  await relations.pass(1);
  const pending = page.getByRole("button", { name: "新建来源词条：neworigin" });
  await expect(pending).toBeVisible();
  await relations.route(0).fulfill({ response: previous });
  await page.getByRole("button", { name: "编辑词条" }).click();
  await expect(page.locator("#notesInput")).toHaveValue(replacement.notes);
  const pronunciation = page.locator("#pronunciationInput");
  await pronunciation.fill("");
  await page.keyboard.press("Control+s");
  await expect(pronunciation).toBeFocused();
  await page.locator("#cancelEditButton").click();
  await expect(pending).toBeVisible();
});

test("a save receipt from before an overwrite cannot unlock or navigate away from the reopened edit", async ({ page, app }) => {
  const selected = page.locator("#entryList .entry-card.active");
  const entryId = await dataAttribute(selected, "data-entry-id");
  const dictionary = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  const replacement = required(dictionary.entries.find((entry) => entry.id === entryId));
  replacement.notes = "imported notes";
  const imports = await holdRequests(page, "POST", /\/api\/import$/);
  const updates = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
  const confirmOverwrite = await openOverwritePicker(page);

  // The old PUT commits before the import. Keep its reply (and a pending
  // navigation) until a second PUT locks the same form for the same ID.
  await openView(page, "editor");
  const form = page.locator("#entryForm");
  const notes = page.locator("#notesInput");
  const edit = page.getByRole("button", { name: "编辑词条" });
  await edit.click();
  await notes.fill("old draft");
  await page.keyboard.press("Control+s");
  await updates.reach(1);
  const old = await updates.route(0).fetch();
  expect(old.ok()).toBe(true);
  await openView(page, "tags");
  await expect(form).toHaveJSProperty("inert", true);

  await confirmOverwrite(dictionary);
  await imports.reach(1);
  await imports.pass(0);
  await expect(toast(page, "数据已导入")).toBeVisible();
  await expect(page.locator("#displayEntryNotes")).toHaveText(replacement.notes);
  await expect(selected).toHaveAttribute("data-entry-id", entryId);
  await edit.click();
  await expect(notes).toHaveValue(replacement.notes);
  await notes.fill("new draft");
  await page.keyboard.press("Control+s");
  await updates.reach(2);
  const delivered = page.waitForResponse((response) => response.request() === updates.route(0).request());
  await updates.route(0).fulfill({ response: old });
  await (await delivered).finished();
  await page.keyboard.press("Escape");
  await expect(form).toBeVisible();
  await expect(form).toHaveJSProperty("inert", true);
  await expect(notes).toHaveValue("new draft");
  await expect(confirmDialog(page)).toBeHidden();
  await updates.pass(1);
  await expect(form).toBeHidden();
  await expect(page.locator("#displayEntryNotes")).toHaveText("new draft");
  await expect(selected).toHaveAttribute("data-entry-id", entryId);
  expect(updates.count()).toBe(2);
});

test.describe("reloading after a confirmed deletion or import", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET \/api\/state$|Test failure/] });

  for (const deletion of [true, false]) {
    test(`the old form is not protected after ${deletion ? "a deletion" : "an import"}, even if the reload fails`, async ({ page, app }) => {
      const exported = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
      const changes = deletion
        ? await holdRequests(page, "DELETE", /\/api\/dictionaries\/[^/]+$/)
        : await holdRequests(page, "POST", /\/api\/import$/);
      const reads = await holdRequests(page, "GET", /\/api\/state$/);
      const name = page.locator("#dictionaryNameInput");
      await openView(page, "manager");
      await name.fill("Unsaved name");
      if (deletion) {
        await page.locator("#deleteDictionaryButton").click();
        await confirmDialog(page).getByRole("button", { name: "确认" }).click();
      } else {
        await page.locator("#importInput").setInputFiles({
          name: "same.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)),
        });
        await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
        await page.getByRole("button", { name: "导入并覆盖" }).click();
      }
      await changes.reach(1);
      expect(await exitPrompt(page)).toBe(true);

      await changes.pass(0);
      await reads.reach(1);
      await expect(name).toHaveValue("Unsaved name");
      expect(await exitPrompt(page)).toBe(false);
      await reads.fail(0);
      await expect(page.locator("#toast")).toBeVisible();
      expect(await exitPrompt(page)).toBe(false);
      // Any navigation retries the reload first.
      await openView(page, "tags");
      await reads.reach(2);
      expect(await exitPrompt(page)).toBe(false);
      await reads.pass(1);
      await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);

      await openView(page, "manager");
      await name.fill("Another name");
      expect(await exitPrompt(page)).toBe(true);
    });
  }
});

test.describe("leaving while a deletion is pending", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 400 DELETE |test refusal/] });

  const start = async (page: Page, draft?: string) => {
    const deletions = await holdRequests(page, "DELETE", /\/api\/dictionaries\/[^/]+$/);
    await openView(page, "manager");
    const name = page.locator("#dictionaryNameInput");
    if (draft) await name.fill(draft);
    await page.locator("#deleteDictionaryButton").click();
    await confirmDialog(page).getByRole("button", { name: "确认" }).click();
    await deletions.reach(1);
    return { deletions, name };
  };

  test("a refusal keeps the draft and asks about it before leaving", async ({ page, app }) => {
    const { deletions, name } = await start(page, "Unsaved name");
    await openView(page, "settings");
    await openView(page, "tags");
    await expect(page.locator("#dictionaryManagerView")).toHaveClass(/\bactive\b/);
    expect(await exitPrompt(page)).toBe(true);
    await deletions.refuse(0);
    await expect(confirmDialog(page)).toContainText("词典设置中有未保存的更改。");
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(name).toHaveValue("Unsaved name");
    await expect(page.locator("#dictionaryForm")).toHaveJSProperty("inert", false);
    expect(await exitPrompt(page)).toBe(true);
    await name.fill("Edited after refusal");
    await openView(page, "settings");
    await confirmDialog(page).getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.locator("#settingsView")).toHaveClass(/\bactive\b/);
    expect((await state(app)).dictionaries[0].name).toBe("Edited after refusal");
  });

  test("a refusal without navigation leaves the draft editable", async ({ page }) => {
    const { deletions, name } = await start(page, "Unsaved name");
    await deletions.refuse(0);
    await expect(page.locator("#toast")).toBeVisible();
    await expect(confirmDialog(page)).toBeHidden();
    await expect(page.locator("#dictionaryForm")).toHaveJSProperty("inert", false);
    await expect(name).toHaveValue("Unsaved name");
    expect(await exitPrompt(page)).toBe(true);
  });

  test("a confirmed deletion continues to the first page chosen, without asking", async ({ page, app }) => {
    const { deletions } = await start(page, "Unsaved name");
    await openView(page, "settings");
    await openView(page, "tags");
    await deletions.pass(0);
    await expect(page.locator("#settingsView")).toHaveClass(/\bactive\b/);
    await expect(confirmDialog(page)).toBeHidden();
    expect(await exitPrompt(page)).toBe(false);
    expect((await state(app)).dictionaries).toHaveLength(0);
  });

  test("an unchanged form does not hold the navigation", async ({ page }) => {
    const { deletions } = await start(page);
    await openView(page, "tags");
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
    await deletions.refuse(0);
    await expect(page.locator("#toast")).toBeVisible();
  });
});

test("leaving an edited configuration asks first", async ({ page, app }) => {
  await openView(page, "manager");
  await createDictionary(page, "Other Dictionary");
  await page.locator("#dictionaryNameInput").fill("Unsaved Name");

  const original = required((await state(app)).dictionaries.find((item) => item.id === app.dictionaryId)).name;
  await cardFor(page, original).getByRole("button", { name: "设为当前" }).click();
  await expect(confirmDialog(page)).toContainText("词典设置中有未保存的更改。");
  await confirmDialog(page).getByRole("button", { name: "取消" }).click();
  await expect(page.locator("#dictionaryNameInput")).toHaveValue("Unsaved Name");
  expect((await state(app)).activeDictionaryId).not.toBe(app.dictionaryId);

  await cardFor(page, original).getByRole("button", { name: "设为当前" }).click();
  await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
  await expect(cardFor(page, original).getByRole("button", { name: "当前" })).toBeVisible();
  expect((await state(app)).dictionaries.map((item) => item.name)).toContain("Other Dictionary");
});
