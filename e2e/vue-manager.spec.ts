// A 5xx can be delivered before or after a transaction. Only route.fetch()
// actually commits here, and a separate client reads the resulting index.
import type { ApiResponse } from "../lib/api-contract.mts";
import { omitField, required } from "../scripts/test-assertions.mts";
import type { TestServer } from "../scripts/test-server.mts";
import type { Page, Route } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { type HeldRequests, dataAttribute, api, exitPrompt, holdRequests, openView, putPreferences, reloadApp } from "./support/app.ts";

const index = (app: TestServer) => api(app, "GET", "/api/state");
const name = (page: Page) => page.locator("#dictionaryNameInput");
const notice = (page: Page) => page.locator("#toast");
const dialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const current = (page: Page) => page.locator("#dictionaryManagerList .dictionary-manager-card")
  .filter({ has: page.getByRole("button", { name: "当前", exact: true }) });
const committed = async (route: Route): Promise<ApiResponse<"GET /api/state">> => {
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  return response.json();
};

async function overwrite(page: Page, app: TestServer) {
  const entry = page.locator("#entryList .entry-card.active").first();
  await expect(page.locator("#editEntryButton")).toBeVisible();
  const id = await dataAttribute(entry, "data-entry-id");
  const file = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  required(file.entries.find(item => item.id === id)).notes = "verified from the replacement";
  file.settings.allowEmptyPronunciation = false;
  await openView(page, "manager");
  const changes = await holdRequests(page, "POST", /\/api\/import$/);
  await page.locator("#importInput").setInputFiles({
    name: "same.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "导入并覆盖" }).click();
  await changes.reach(1);
  const receipt = await committed(changes.route(0));
  expect((await index(app)).dictionaries[0].updatedAt).toBe(file.updatedAt);
  return { changes, receipt };
}

async function verifyReplacement(page: Page, changes: HeldRequests) {
  await openView(page, "editor");
  await expect(page.locator("#displayEntryNotes")).toHaveText("verified from the replacement");
  await page.locator("#editEntryButton").click();
  await expect(page.locator("#notesInput")).toHaveValue("verified from the replacement");
  await page.locator("#pronunciationInput").fill("");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#pronunciationInput")).toBeFocused();
  expect(changes.count()).toBe(1);
}

async function filterEntries(page: Page) {
  await openView(page, "tags");
  await page.locator('#tagManagerZones [data-tag="loan"] [data-tag-control="count"]').click();
  await expect(page.locator("#activeFilterLabel")).toBeVisible();
  await page.locator("#searchInput").fill("veryrareword");
  await expect(page.locator("#entryListStatusCount")).toContainText(/^0 /);
}

test("deleting an inactive dictionary keeps the current entry and its list", async ({ page, app }) => {
  const other = await api(app, "POST", "/api/dictionaries", { name: "Other dictionary" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
  await reloadApp(page);
  const target = page.locator("#entryList .entry-card").nth(2);
  const id = await dataAttribute(target, "data-entry-id");
  await target.click();
  const active = page.locator("#entryList .entry-card.active");
  await expect(active).toHaveAttribute("data-entry-id", id);
  await openView(page, "manager");
  const card = page.locator(".dictionary-manager-card").filter({ hasText: other.name });
  await card.getByRole("button", { name: "配置" }).click();
  await page.locator("#deleteDictionaryButton").click();
  await page.locator("#confirmAcceptButton").click();
  await expect(notice(page)).toContainText("词典已删除");
  await openView(page, "editor");
  await expect(active).toHaveAttribute("data-entry-id", id);
  expect((await index(app)).activeDictionaryId).toBe(app.dictionaryId);
});

for (const mode of ["create", "import", "overwrite"]) {
  test(mode + " opens a clean entry list instead of the previous dictionary's empty query", async ({ page, app }) => {
    await filterEntries(page);
    await openView(page, "manager");
    if (mode === "create") {
      await page.locator("#addDictionaryButton").click();
      await name(page).fill("Empty dictionary");
      await page.locator("#dictionaryForm button[type=submit]").click();
      await expect(notice(page)).toContainText("词典已创建");
    } else {
      const file = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
      if (mode === "import") omitField(file, "id");
      file.name = "Replaced dictionary";
      await page.locator("#importInput").setInputFiles({
        name: "test.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
      });
      if (mode === "overwrite") await page.getByRole("button", { name: "导入并覆盖" }).click();
      await expect(current(page)).toContainText(file.name);
    }
    await openView(page, "editor");
    await expect(page.locator("#searchInput")).toHaveValue("");
    await expect(page.locator("#entryListStatus")).toBeHidden();
    if (mode === "create") await expect(page.locator("#entryList")).toContainText("还没有词条");
    else await expect(page.locator("#entryList .entry-card.active")).toBeVisible();
  });
}

test("an overwrite permits navigation but protects the outgoing workspace until the replacement is read", async ({ page, app }) => {
  const { changes, receipt } = await overwrite(page, app);
  const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
  const updates = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
  await openView(page, "editor");
  const button = page.locator("#editEntryButton");
  await expect(button).toBeVisible();
  await button.evaluate(node => node.focus());
  await expect(button).not.toBeFocused();
  await page.keyboard.press("Control+e");
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#entryForm")).toBeHidden();
  await openView(page, "docs");
  const docs = page.locator("#docsMarkdownInput");
  await docs.evaluate(node => node.focus());
  await expect(docs).not.toBeFocused();
  await changes.route(0).fulfill({ json: receipt });
  await reads.reach(1);
  await openView(page, "editor");
  await page.keyboard.press("Control+e");
  await expect(page.locator("#entryForm")).toBeHidden();
  await reads.pass(0);
  await expect(page.locator("#displayEntryNotes")).toHaveText("verified from the replacement");
  await button.click();
  await expect(page.locator("#notesInput")).toHaveValue("verified from the replacement");
  expect(await exitPrompt(page)).toBe(false);
  expect(updates.count()).toBe(0);
});

test.describe("an overwrite refused before writing", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 400 POST \/api\/import$|^Error: test refusal\n\s+at readResponse\b/] });
  test("a refused overwrite unlocks the original dictionary and retains its query", async ({ page, app }) => {
    await filterEntries(page);
    const file = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
    await openView(page, "manager");
    const imports = await holdRequests(page, "POST", /\/api\/import$/);
    await page.locator("#importInput").setInputFiles({
      name: "test.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
    });
    await page.getByRole("button", { name: "导入并覆盖" }).click();
    await imports.reach(1);
    await openView(page, "editor");
    await imports.refuse(0);
    await expect(page.locator("#entryDisplay")).toHaveJSProperty("inert", false);
    await expect(page.locator("#searchInput")).toHaveValue("veryrareword");
    await expect(page.locator("#activeFilterLabel")).toBeVisible();
    await page.keyboard.press("Control+Shift+Enter");
    await expect(page.locator("#lemmaInput")).toBeFocused();
  });
});

test.describe("an import without a valid receipt", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 POST \/api\/import$|^Error: Test failure\b|^Error: Missing or mismatched dictionary (index|change)\b/] });

  test("a committed overwrite followed by 500 retires same-ID details and settings", async ({ page, app }) => {
    const { changes } = await overwrite(page, app);
    await changes.fail(0);
    await expect(notice(page)).toContainText("导入结果未确认");
    await verifyReplacement(page, changes);
  });

  test("a malformed success and an unusable index never unlock the outgoing workspace", async ({ page, app }) => {
    const { changes, receipt } = await overwrite(page, app);
    const reads = await holdRequests(page, "GET", /\/api\/state$/);
    await changes.route(0).fulfill({ json: { ...receipt, activeDictionaryId: "" } });
    await reads.reach(1);
    await reads.route(0).fulfill({ json: { ...receipt, dictionaries: [] } });
    await expect(notice(page)).toContainText("未确认");
    await expect(page.locator("#managerGrid")).toHaveJSProperty("inert", true);
    await page.keyboard.press("Control+Enter");
    await expect(page.locator("#quickEntryDialog")).toBeHidden();
    await openView(page, "editor");
    await reads.reach(2);
    await reads.pass(1);
    await expect(page.locator("#editorView")).toBeVisible();
    await expect(notice(page)).toContainText("导入结果未确认");
    await verifyReplacement(page, changes);
  });
});

async function startDeletion(page: Page) {
  const changes = await holdRequests(page, "DELETE", /\/api\/dictionaries\/[^/]+$/);
  await openView(page, "manager");
  await name(page).fill("a real unsaved profile");
  await page.locator("#deleteDictionaryButton").click();
  await dialog(page).getByRole("button", { name: "确认" }).click();
  await changes.reach(1);
  return changes;
}

test.describe("a deletion without a valid receipt", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 (DELETE \/api\/dictionaries\/[^/]+|GET \/api\/state)$|^Error: Test failure\b|^Error: Missing or mismatched dictionary (change|index)\b/] });

  test("a committed deletion with a lost receipt cannot save a profile against a removed dictionary", async ({ page, app }) => {
    const changes = await startDeletion(page);
    const writes = await holdRequests(page, "PUT", /\/meta$/);
    await committed(changes.route(0));
    await changes.fail(0);
    await expect(notice(page)).toContainText("删除结果未确认");
    expect((await index(app)).dictionaries).toHaveLength(0);
    await expect(page.locator("#dictionaryId")).toHaveValue("");
    await expect(name(page)).toHaveValue("");
    expect(await exitPrompt(page)).toBe(false);
    await page.keyboard.press("Control+s");
    expect(writes.count()).toBe(0);
    expect(changes.count()).toBe(1);
  });

  test("an incomplete delete response does not release a draft when the dictionary remains", async ({ page, app }) => {
    const changes = await startDeletion(page);
    const reads = await holdRequests(page, "GET", /\/api\/state$/);
    // Even a well-formed old index cannot acknowledge deletion of a row it still lists.
    await changes.route(0).fulfill({ json: await index(app) });
    await reads.reach(1);
    expect(await exitPrompt(page)).toBe(true);
    await reads.fail(0);
    await expect(notice(page)).toContainText("未确认");
    expect(await exitPrompt(page)).toBe(true);
    await openView(page, "tags");
    await reads.reach(2);
    await reads.pass(1);
    await expect(page.locator("#managerGrid")).toHaveJSProperty("inert", false);
    await expect(page.locator("#dictionaryManagerView")).toBeVisible();
    await expect(name(page)).toHaveValue("a real unsaved profile");
    expect(await exitPrompt(page)).toBe(true);
    await openView(page, "tags");
    await dialog(page).getByRole("button", { name: "保存", exact: true }).click();
    // Saving the preserved profile now refreshes the dictionary list.
    await reads.reach(3);
    await reads.pass(2);
    await expect(page.locator("#tagsView")).toBeVisible();
    expect((await index(app)).dictionaries[0].name).toBe("a real unsaved profile");
    expect(changes.count()).toBe(1);
  });

  test("a 500 without a commit keeps both the profile and the exit warning", async ({ page, app }) => {
    const changes = await startDeletion(page);
    await changes.fail(0);
    await expect(notice(page)).toContainText("删除结果未确认");
    expect((await index(app)).dictionaries[0].id).toBe(app.dictionaryId);
    await expect(name(page)).toHaveValue("a real unsaved profile");
    expect(await exitPrompt(page)).toBe(true);
    await expect(page.locator("#managerGrid")).toHaveJSProperty("inert", false);
    await name(page).fill("still editable");
    await page.keyboard.press("Control+s");
    await expect(notice(page)).toContainText("已保存");
    expect((await index(app)).dictionaries[0].name).toBe("still editable");
  });
});

async function activate(page: Page, app: TestServer) {
  const target = await api(app, "POST", "/api/dictionaries", { name: "Actual switch target" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
  await reloadApp(page);
  await openView(page, "manager");
  const changes = await holdRequests(page, "POST", /\/activate$/);
  await page.locator('.dictionary-manager-card [data-action="activate"]').first().click();
  await changes.reach(1);
  return { changes, target };
}

test.describe("activation", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 POST .*\/activate$|^Error: Test failure\b/] });

  test("an activation committed before a 500 is reconciled before the next write", async ({ page, app }) => {
    const { changes, target } = await activate(page, app);
    await committed(changes.route(0));
    await changes.fail(0);
    await expect(notice(page)).toContainText("切换结果未确认");
    await expect(current(page)).toContainText(target.name);
    await openView(page, "settings");
    const writes = await holdRequests(page, "PUT", /\/settings$/);
    await page.locator("#searchHighlightInput").uncheck();
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect(new URL(writes.route(0).request().url()).pathname).toBe("/api/dictionaries/" + target.id + "/settings");
    await writes.pass(0);
    await expect(notice(page)).toContainText("词典配置已保存");
    expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).settings.searchHighlight).toBe(true);
    expect(changes.count()).toBe(1);
  });

  test("navigation is available during activation but drafts cannot start in the outgoing workspace", async ({ page, app }) => {
    const { changes, target } = await activate(page, app);
    await openView(page, "docs");
    const docs = page.locator("#docsMarkdownInput");
    await expect(docs).toBeVisible();
    await docs.evaluate(node => node.focus());
    await expect(docs).not.toBeFocused();
    await openView(page, "editor");
    await expect(page.locator("#editEntryButton")).toBeVisible();
    await page.keyboard.press("Control+e");
    await expect(page.locator("#entryForm")).toBeHidden();
    await page.keyboard.press("Control+Shift+Enter");
    await expect(page.locator("#entryForm")).toBeHidden();
    await changes.pass(0);
    await expect(notice(page)).toContainText(target.name);
    await page.keyboard.press("Control+Shift+Enter");
    await expect(page.locator("#lemmaInput")).toBeFocused();
    expect((await index(app)).activeDictionaryId).toBe(target.id);
  });
});

for (const uiLanguage of ["zh", "en"] as const) {
  test("overwrite warns about pending writes and offers a reachable cancel at 320px in " + uiLanguage, async ({ page, app }) => {
    await putPreferences(app, { uiLanguage });
    await reloadApp(page);
    const file = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
    const requests = await holdRequests(page, "POST", /\/api\/import$/);
    await openView(page, "manager");
    await page.setViewportSize({ width: 320, height: 610 });
    await page.locator("#importInput").setInputFiles({
      name: "same.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
    });
    const warning = page.getByRole("dialog", { name: uiLanguage === "zh" ? "词典 ID 已存在" : "Dictionary ID already exists" });
    await expect(warning).toContainText(uiLanguage === "zh" ? "旧保存请求" : "earlier save request");
    await expect(warning).toContainText(file.name);
    const accept = warning.locator("#confirmAcceptButton");
    const cancel = warning.locator("#confirmCancelButton");
    await expect(accept).toHaveAttribute("data-control-tone", "danger");
    await expect(accept).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await cancel.click();
    await expect(warning).toBeHidden();
    expect(requests.count()).toBe(0);
    expect(await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`)).toEqual(file);
  });
}
