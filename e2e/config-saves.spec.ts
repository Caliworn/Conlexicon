// Hold both sides of a real configuration write. A pending form owns one
// request, one result and at most one navigation target.
import type { ApiResponse, SettingsSaveResponse } from "../lib/api-contract.mts";
import { omitField, required } from "../scripts/test-assertions.mts";
import type { Locator, Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { type TextControl, api, exitPrompt, holdRequests, openView, putSettings, reloadApp, replaceFixture } from "./support/app.ts";

const dialog = (page: Page) => page.locator("#confirmDialog");
const toast = (page: Page) => page.locator("#toast");
const viewId = (page: Page) => page.locator(".view.active");
const dictionary = (app: TestServer) => api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
const state = (app: TestServer) => api(app, "GET", "/api/state");

type Workspace = Awaited<ReturnType<typeof dictionary>>;

const forms = [
  {
    label: "other settings", page: "settings", form: "#settingsForm", url: /\/settings$/,
    next: "#allowEmptyPronunciationInput", stored: (data: Workspace) => data.settings.searchHighlight, expected: false,
    change: (page: Page) => page.locator("#searchHighlightInput").uncheck(),
  },
  {
    label: "IPA", page: "ipa", form: "#ipaForm", url: /\/settings\/ipa$/,
    next: "#ipaVowelsInput", stored: (data: Workspace) => data.settings.ipa?.defaultStress, expected: 3,
    change: (page: Page) => page.locator("#ipaDefaultStressInput").fill("3"),
  },
  {
    label: "morphology functions", page: "morphology-functions", form: "#morphologyFunctionsForm", url: /\/morphology$/,
    next: "#morphologyRightVObjectsInput", stored: (data: Workspace) => data.morphology.functions.leftV, expected: ["a", "e"],
    change: (page: Page) => page.locator("#morphologyLeftVObjectsInput").fill("a,e"),
  },
  {
    label: "dictionary metadata", page: "manager", form: "#dictionaryForm", url: /\/meta$/,
    next: "#dictionaryLanguageInput", stored: (data: Workspace) => data.name, expected: "Updated dictionary",
    change: (page: Page) => page.locator("#dictionaryNameInput").fill("Updated dictionary"),
  },
];

for (const spec of forms.filter(form => form.page !== "manager")) {
  test(spec.label + " form keeps untouched imported lists and literal rule text on unrelated saves", async ({ page, app }) => {
    const ipa = {
      mappings: [{ from: " ", to: "", before: "", after: "" }, { from: " k ", to: " g ", before: " ", after: "" }],
      syllable: { separator: " " },
    };
    const customRules = [{ canonical: " z ", variants: [" x ", "u\nv"] }];
    const ipaKeyboard = ["a b", "k,p"];
    const rightV = ["a,b", "e"];
    await replaceFixture(page, app, {
      id: app.dictionaryId, name: "lists", entries: [{ id: "sample", lemma: "test" }],
      settings: { ipa, ipaKeyboard, searchHighlight: true, search: { normalization: { customRules } } },
      morphology: { slots: [], functions: { leftV: ["o"], rightV } },
    });
    await openView(page, spec.page);
    expect.soft(await exitPrompt(page)).toBe(false);
    const writes = await holdRequests(page, "PUT", spec.url);
    await spec.change(page);
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await writes.pass(0);
    await expect(page.locator(spec.form)).toHaveJSProperty("inert", false);
    const saved = await dictionary(app);
    expect(spec.stored(saved)).toEqual(spec.expected);
    expect(saved).toMatchObject({
      settings: { ipa, ipaKeyboard, search: { normalization: { customRules } } },
      morphology: { functions: { rightV } },
    });
    expect(await exitPrompt(page)).toBe(false);

    // Updating one part of a rule must not reparse its other fields.
    if (spec.page === "morphology-functions") return;
    if (spec.page === "ipa") {
      await page.locator('#ipaForm [data-field="to"]').last().fill("  changed  ");
      ipa.mappings[1].to = "changed";
    } else {
      await page.locator("[data-search-rule-canonical]").fill("  changed  ");
      customRules[0].canonical = "changed";
    }
    await page.keyboard.press("Control+s");
    await writes.reach(2);
    await writes.pass(1);
    await expect(page.locator(spec.form)).toHaveJSProperty("inert", false);
    expect((await dictionary(app)).settings).toMatchObject({ ipa, ipaKeyboard, search: { normalization: { customRules } } });
    expect(await exitPrompt(page)).toBe(false);
  });
}

for (const spec of forms) {
  test(spec.label + " prompts on exit until its changes are saved or discarded", async ({ page }) => {
    await openView(page, spec.page);
    expect(await exitPrompt(page)).toBe(false);
    await spec.change(page);
    expect(await exitPrompt(page)).toBe(true);
    await openView(page, "tags");
    await dialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(viewId(page)).toHaveId("tagsView");
    // The hidden controls still hold what was discarded.
    expect(await exitPrompt(page)).toBe(false);

    await openView(page, spec.page);
    expect(await exitPrompt(page)).toBe(false);
    await spec.change(page);
    const writes = await holdRequests(page, "PUT", spec.url);
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect(await exitPrompt(page)).toBe(true);
    await writes.pass(0);
    await expect(page.locator(spec.form)).toHaveJSProperty("inert", false);
    expect(await exitPrompt(page)).toBe(false);
  });
}

test("the first dictionary's form prompts on exit without an active dictionary", async ({ page }) => {
  await openView(page, "manager");
  await page.locator("#deleteDictionaryButton").click();
  await dialog(page).getByRole("button", { name: "确认" }).click();
  await expect(page.locator("#dictionaryMode")).toHaveText("新建");
  expect(await exitPrompt(page)).toBe(false);
  await page.locator("#dictionaryNameInput").fill("First");
  expect(await exitPrompt(page)).toBe(true);
  await page.keyboard.press("Control+s");
  await expect(page.locator("#dictionaryMode")).toHaveText("配置");
  expect(await exitPrompt(page)).toBe(false);
});

async function submitAgain(page: Page, form: Locator) {
  await page.keyboard.press("Control+s");
  // A programmatic submit is still possible on an inert form.
  await form.evaluate((node: HTMLFormElement) => node.requestSubmit());
}

for (const spec of forms) {
  for (const committed of [false, true]) {
    const held = committed ? "receipt" : "write";
    test(spec.label + " accepts one submission while holding its " + held, async ({ page, app }) => {
      await openView(page, spec.page);
      const form = page.locator(spec.form);
      const next = page.locator(spec.next);
      const before = spec.stored(await dictionary(app));
      const writes = await holdRequests(page, "PUT", spec.url);
      await spec.change(page);
      if (committed) await form.locator('button[type="submit"]').click();
      else await page.keyboard.press("Control+s");
      await writes.reach(1);
      const receipt = committed ? await writes.route(0).fetch() : null;
      expect(spec.stored(await dictionary(app))).toEqual(committed ? spec.expected : before);

      await expect(form).toHaveJSProperty("inert", true);
      await expect(form).toHaveAttribute("aria-busy", "true");
      await expect(page.locator("#configSaveStatus")).toBeVisible();
      const value = await next.inputValue();
      await next.evaluate((el) => el.focus());
      await expect(next).not.toBeFocused();
      if (spec.page === "settings") {
        await next.click({ force: true });
        await expect(next).toBeChecked();
      } else {
        await page.keyboard.insertText("discarded?");
        await expect(next).toHaveValue(value);
      }
      await submitAgain(page, form);
      await openView(page, spec.page);
      await expect(form).toHaveJSProperty("inert", true);
      if (!committed) {
        await openView(page, "tags");
        await openView(page, "docs");
        await expect(dialog(page)).toBeHidden();
        await expect(form).toBeVisible();
      }
      expect(writes.count()).toBe(1);

      if (receipt) await writes.route(0).fulfill({ response: receipt });
      else await writes.pass(0);
      await expect(form).toHaveJSProperty("inert", false);
      await expect(form).not.toHaveAttribute("aria-busy", "true");
      await expect(page.locator("#configSaveStatus")).toBeHidden();
      if (committed) {
        await expect(form).toBeVisible();
        if (spec.page === "settings") await next.uncheck();
        else await next.fill("next");
        await openView(page, "tags");
        await expect(dialog(page)).toBeVisible();
        await page.keyboard.press("Escape");
        if (spec.page === "settings") await expect(next).not.toBeChecked();
        else await expect(next).toHaveValue("next");
      } else {
        await expect(viewId(page)).toHaveId("tagsView");
      }
      expect(writes.count()).toBe(1);
      expect(spec.stored(await dictionary(app))).toEqual(spec.expected);
    });
  }
}

for (const [view, selector, value] of [
  ["manager", "#dictionaryNameInput", " "],
  ["ipa", "#ipaDefaultStressInput", "2x"],
  ["settings", "[data-search-enabled]", null],
] as const) {
  test(view + " keeps the invalid field editable when saving from the leave prompt", async ({ page }) => {
    await openView(page, view);
    const field = page.locator(selector).first();
    const writes = await holdRequests(page, "PUT", /\/(settings|settings\/ipa|meta)$/);
    if (value === null) {
      for (const box of await page.locator(selector).all()) await box.uncheck();
    } else {
      await field.fill(value);
    }
    await openView(page, "tags");
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Control+s");
    await expect(dialog(page)).toBeHidden();
    await expect(field).toBeFocused();
    if (value === null) await expect(field).not.toBeChecked();
    else await expect(field).toHaveValue(value);
    expect(writes.count()).toBe(0);
  });
}

test("saving on leave cannot drop a function object referenced by a table", async ({ page, app }) => {
  const { morphology } = await dictionary(app);
  morphology.functions.leftV = ["a"];
  const cell = required(morphology.slots[0].tables[0].cells.find((item) => item.kind === "rule"));
  cell.sourceText = "{}/leftV(a)=x;else=y/";
  await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/morphology`, morphology);
  await reloadApp(page);
  await openView(page, "morphology-functions");
  const writes = await holdRequests(page, "PUT", /\/morphology$/);
  const field = page.locator("#morphologyLeftVObjectsInput");
  await field.fill("e");
  await openView(page, "tags");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Control+s");
  await expect(dialog(page)).toContainText("leftV(a)");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("e");
  await expect(field).toBeEditable();
  expect(writes.count()).toBe(0);
  expect((await dictionary(app)).morphology.functions.leftV).toEqual(["a"]);
});

test("opening a profile with surrounding whitespace stays clean and unrelated saves preserve its text", async ({ page, app }) => {
  const path = `/api/dictionaries/${app.dictionaryId}/meta` as const;
  const saved = await api(app, "PUT", path, { name: "Original", language: "  sample  ", description: "  first\nlast  " });
  expect(saved.description).toBe("  first\nlast  ");
  await reloadApp(page);
  await openView(page, "manager");
  await expect(page.locator("#dictionaryDescriptionInput")).toHaveValue(saved.description);
  expect(await exitPrompt(page)).toBe(false);
  await openView(page, "ipa");
  await expect(viewId(page)).toHaveId("ipaView");
  await openView(page, "manager");
  const name = page.locator("#dictionaryNameInput");
  await name.fill("  Edited  ");
  expect(await exitPrompt(page)).toBe(true);
  const write = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === "PUT");
  await page.keyboard.press("Control+s");
  expect((await write).ok()).toBe(true);
  await expect(name).toHaveValue("Edited");
  expect(await dictionary(app)).toMatchObject({ name: "Edited", language: saved.language, description: saved.description });
  expect(await exitPrompt(page)).toBe(false);
  await page.locator("#dictionaryDescriptionInput").fill("  updated  ");
  await openView(page, "tags");
  await dialog(page).getByRole("button", { name: "保存", exact: true }).click();
  await expect(viewId(page)).toHaveId("tagsView");
  expect((await dictionary(app)).description).toBe("updated");
});

test("choosing an import first checks the profile, then separately confirms overwrite", async ({ page, app }) => {
  const replacement = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  const file = { name: "same.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(replacement)) };
  await openView(page, "manager");
  const imports = await holdRequests(page, "POST", /\/api\/import$/);
  const field = page.locator("#dictionaryDescriptionInput");
  await field.fill("edited before import");
  const input = page.locator("#importInput");
  await input.setInputFiles(file);
  await expect(dialog(page)).toContainText("词典设置中有未保存的更改");
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("");
  await expect(field).toHaveValue("edited before import");

  await input.setInputFiles(file);
  await expect(dialog(page)).toContainText("词典设置中有未保存的更改");
  await page.keyboard.press("Control+s");
  await expect(dialog(page)).toContainText("词典 ID 已存在");
  expect((await dictionary(app)).description).toBe("edited before import");
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue("");
  await expect(field).toBeEditable();
  expect(imports.count()).toBe(0);
});

test("a held save key is consumed without submitting a new configuration", async ({ page }) => {
  await openView(page, "settings");
  await page.locator("#searchHighlightInput").uncheck();
  const result = await page.locator("#settingsForm").evaluate((form) => {
    let submits = 0;
    form.addEventListener("submit", () => { submits++; });
    const key = new KeyboardEvent("keydown", {
      key: "s", ctrlKey: true, repeat: true, bubbles: true, cancelable: true,
    });
    form.dispatchEvent(key);
    return { prevented: key.defaultPrevented, submits };
  });
  expect(result).toEqual({ prevented: true, submits: 0 });
});

async function startCreating(page: Page) {
  await openView(page, "manager");
  await page.locator("#addDictionaryButton").click();
  await page.locator("#dictionaryNameInput").fill("New profile");
  const creates = await holdRequests(page, "POST", /\/api\/dictionaries$/);
  await page.keyboard.press("Control+s");
  await creates.reach(1);
  return creates;
}

test("a new dictionary has one POST and stays locked through the index refresh", async ({ page, app }) => {
  const count = (await state(app)).dictionaries.length;
  const creates = await startCreating(page);
  const refresh = await holdRequests(page, "GET", /\/api\/state$/);
  const form = page.locator("#dictionaryForm");
  await submitAgain(page, form);
  const receipt = await creates.route(0).fetch<ApiResponse<"POST /api/dictionaries">>();
  const created = await receipt.json();
  await submitAgain(page, form);
  await creates.route(0).fulfill({ response: receipt });
  await refresh.reach(1);
  await expect(page.locator("#dictionaryId")).toHaveValue(created.id);
  await expect(form).toHaveJSProperty("inert", true);
  await submitAgain(page, form);
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("#quickEntryPanel")).toBeHidden();
  await expect(toast(page)).toContainText("稍后再打开快速录入");
  await openView(page, "tags");
  await page.locator("#addDictionaryButton").click();
  await expect(dialog(page)).toBeHidden();
  await expect(form).toBeVisible();
  await refresh.pass(0);
  await expect(viewId(page)).toHaveId("tagsView");
  await expect(page.locator("#tagsView [data-active-dictionary-name]")).toHaveText("New profile");
  expect(creates.count()).toBe(1);
  expect((await state(app)).dictionaries).toHaveLength(count + 1);
});

test("configuring another dictionary waits for a metadata save and keeps the first target", async ({ page, app }) => {
  const other = await api(app, "POST", "/api/dictionaries", { name: "Other profile" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
  await reloadApp(page);
  await openView(page, "manager");
  const writes = await holdRequests(page, "PUT", /\/meta$/);
  await page.locator("#dictionaryDescriptionInput").fill("before selecting another");
  await page.keyboard.press("Control+s");
  await writes.reach(1);
  await page.locator(".dictionary-manager-card", { hasText: other.name }).locator('[data-action="config"]').click();
  await openView(page, "ipa");
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator("#dictionaryId")).toHaveValue(app.dictionaryId);
  await writes.pass(0);
  await expect(page.locator("#dictionaryId")).toHaveValue(other.id);
  await expect(page.locator("#dictionaryNameInput")).toHaveValue(other.name);
  expect((await dictionary(app)).description).toBe("before selecting another");
  expect(writes.count()).toBe(1);
});

test("a workspace change cannot accept settings for the previous dictionary", async ({ page, app }) => {
  const other = await api(app, "POST", "/api/dictionaries", { name: "Switch target" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
  await reloadApp(page);
  await openView(page, "manager");
  const activation = await holdRequests(page, "POST", /\/activate$/);
  const refresh = await holdRequests(page, "GET", /\/api\/state$/);
  const writes = await holdRequests(page, "PUT", /\/settings(\/ipa)?$/);
  await page.locator('.dictionary-manager-card [data-action="activate"]').first().click();
  await activation.reach(1);
  await openView(page, "settings");
  const highlight = page.locator("#searchHighlightInput");
  await highlight.evaluate((el) => el.focus());
  await expect(highlight).not.toBeFocused();
  await submitAgain(page, page.locator("#settingsForm"));
  await activation.pass(0);
  await refresh.reach(1);
  await openView(page, "ipa");
  const vowels = page.locator("#ipaVowelsInput");
  await vowels.evaluate((el) => el.focus());
  await expect(vowels).not.toBeFocused();
  await expect(dialog(page)).toBeHidden();
  await refresh.pass(0);
  await expect(page.locator("#ipaView [data-active-dictionary-name]")).toHaveText(other.name);
  await vowels.fill("a");
  await page.keyboard.press("Control+s");
  await writes.reach(1);
  expect(new URL(writes.route(0).request().url()).pathname).toBe("/api/dictionaries/" + other.id + "/settings/ipa");
  await writes.pass(0);
  await expect(toast(page)).toContainText("IPA 设置已保存");
  expect(writes.count()).toBe(1);
});

test.describe("a switch interrupted after activation", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET \/api\/(state|dictionaries\/[^/]+)$|Test failure/] });

  for (const workspace of [false, true]) {
    test("a failed " + (workspace ? "workspace" : "index") + " read keeps settings bound to the displayed dictionary", async ({ page, app }) => {
      const first = await dictionary(app);
      const other = await api(app, "POST", "/api/dictionaries", { name: "Switch target" });
      await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
      await reloadApp(page);
      await openView(page, "manager");
      const changes = await holdRequests(page, "POST", /\/activate$/);
      const reads = await holdRequests(page, "GET", workspace ? /\/api\/dictionaries\/[^/]+$/ : /\/api\/state$/);
      const writes = await holdRequests(page, "PUT", /\/settings$/);
      await page.locator('.dictionary-manager-card [data-action="activate"]').first().click();
      await changes.reach(1);
      await openView(page, "settings");
      await changes.pass(0);
      await reads.reach(1);
      await reads.fail(0);
      await expect(toast(page)).toContainText("当前页面仍显示原词典");
      await expect(page.locator("#settingsView [data-active-dictionary-name]")).toHaveText(first.name);
      await page.locator("#searchHighlightInput").uncheck();
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      expect(new URL(writes.route(0).request().url()).pathname).toBe("/api/dictionaries/" + first.id + "/settings");
      await writes.pass(0);
      await expect(toast(page)).toContainText("词典配置已保存");
      expect((await api(app, "GET", `/api/dictionaries/${other.id}`)).settings.searchHighlight).toBe(true);
    });
  }
});

test("a late document receipt does not supersede a save of the open dictionary profile", async ({ page, app }) => {
  await putSettings(app, { docsAutoSave: false });
  await reloadApp(page);
  await openView(page, "docs");
  const docs = await holdRequests(page, "PUT", /\/docs$/);
  const profiles = await holdRequests(page, "PUT", /\/meta$/);
  const input = page.locator("#docsMarkdownInput");
  await input.fill("sent first");
  await page.keyboard.press("Control+s");
  await docs.reach(1);
  const documentReply = await docs.route(0).fetch();
  await input.fill("discard only the later change");
  await openView(page, "manager");
  await dialog(page).getByRole("button", { name: "放弃更改" }).click();

  await page.locator("#dictionaryNameInput").fill("Current profile");
  await page.keyboard.press("Control+s");
  await profiles.reach(1);
  const metadataReply = await profiles.route(0).fetch();
  await openView(page, "tags");
  await docs.route(0).fulfill({ response: documentReply });
  // Confirming the document does not settle the profile, which still protects itself.
  expect(await exitPrompt(page)).toBe(true);
  await profiles.route(0).fulfill({ response: metadataReply });
  await expect(page.locator("#tagsView [data-active-dictionary-name]")).toHaveText("Current profile");
  expect(await exitPrompt(page)).toBe(false);
  const saved = await dictionary(app);
  expect(saved.name).toBe("Current profile");
  expect(saved.docs.markdown).toBe("sent first");
  expect(profiles.count()).toBe(1);
});

test.describe("reloading a replaced workspace", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET \/api\/(state|dictionaries\/[^/]+)$|^Error: Test failure\b.*refreshAfterChange/s] });

  test("an acknowledged overwrite blocks stale settings until navigation retries the read", async ({ page, app }) => {
    const replacement = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
    replacement.settings.allowEmptyPronunciation = false;
    await openView(page, "manager");
    const imports = await holdRequests(page, "POST", /\/api\/import$/);
    const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
    const writes = await holdRequests(page, "PUT", /\/settings$/);
    await page.locator("#importInput").setInputFiles({
      name: "overwrite.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(replacement)),
    });
    await page.locator("#confirmAcceptButton").click();
    await imports.reach(1);
    await imports.pass(0);
    await reads.reach(1);
    await openView(page, "settings");
    const field = page.locator("#allowEmptyPronunciationInput");
    await expect(field).toBeChecked();
    await reads.fail(0);
    await expect(toast(page)).toContainText("数据已导入，但工作区加载失败");
    await field.evaluate((el) => el.focus());
    await expect(field).not.toBeFocused();
    await submitAgain(page, page.locator("#settingsForm"));

    await openView(page, "settings");
    await reads.reach(2);
    await reads.pass(1);
    await expect(field).not.toBeChecked();
    await field.focus();
    await expect(field).toBeFocused();
    expect((await dictionary(app)).settings.allowEmptyPronunciation).toBe(false);
    expect(writes.count()).toBe(0);
    expect(imports.count()).toBe(1);
  });

  test("a failed index read after deletion cannot reopen the deleted profile", async ({ page }) => {
    await openView(page, "manager");
    const deletes = await holdRequests(page, "DELETE", /\/api\/dictionaries\/[^/]+$/);
    const reads = await holdRequests(page, "GET", /\/api\/state$/);
    const writes = await holdRequests(page, "PUT", /\/meta$/);
    await page.locator("#deleteDictionaryButton").click();
    await page.locator("#confirmAcceptButton").click();
    await deletes.reach(1);
    await deletes.pass(0);
    await reads.reach(1);
    await reads.fail(0);
    await expect(toast(page)).toContainText("词典已删除，但工作区加载失败");
    await expect(page.locator("#addDictionaryButton")).toBeDisabled();
    await submitAgain(page, page.locator("#dictionaryForm"));
    await openView(page, "manager");
    await reads.reach(2);
    await reads.pass(1);
    await expect(page.locator("#dictionaryId")).toHaveValue("");
    await expect(page.locator("#addDictionaryButton")).toBeEnabled();
    await expect(page.locator(".dictionary-manager-card")).toHaveCount(0);
    expect(deletes.count()).toBe(1);
    expect(writes.count()).toBe(0);
  });
});

test.describe("recovering dictionary creation", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 GET \/api\/state$|^Could not check the dictionary list after creation Error: Test failure/] });

  test("a failed refresh after confirmation does not repeat creation", async ({ page, app }) => {
    const creates = await startCreating(page);
    const refresh = await holdRequests(page, "GET", /\/api\/state$/);
    const updates = await holdRequests(page, "PUT", /\/meta$/);
    await openView(page, "tags");
    await creates.pass(0);
    await refresh.reach(1);
    const id = (await state(app)).activeDictionaryId;
    await refresh.fail(0);
    await expect(toast(page)).toContainText("配置已保存，但刷新失败");
    await expect(viewId(page)).toHaveId("dictionaryManagerView");
    await expect(page.locator("#dictionaryId")).toHaveValue(id);
    await page.keyboard.press("Control+s");
    await expect(toast(page)).toContainText("没有需要保存的更改");
    await page.locator("#dictionaryLanguageInput").fill("edited after creation");
    await page.keyboard.press("Control+s");
    await updates.reach(1);
    expect(new URL(updates.route(0).request().url()).pathname).toBe("/api/dictionaries/" + id + "/meta");
    await updates.pass(0);
    await refresh.reach(2);
    await refresh.pass(1);
    await expect(toast(page)).toContainText("词典配置已保存");
    expect(creates.count()).toBe(1);
  });

  test("a lost creation reply asks before retry and reloads the list when discarded", async ({ page, app }) => {
    const creates = await startCreating(page);
    const receipt = await creates.route(0).fetch<ApiResponse<"POST /api/dictionaries">>();
    const { id } = await receipt.json();
    await creates.route(0).abort("failed");
    await expect(toast(page)).toContainText("重复创建词典");
    await expect(page.locator(".dictionary-manager-card", { hasText: "New profile" })).toHaveCount(1);
    await expect(page.locator("#dictionaryId")).toHaveValue("");
    await page.keyboard.press("Control+s");
    await expect(dialog(page)).toContainText("重复创建词典");
    await page.keyboard.press("Escape");
    await expect(page.locator("#dictionaryNameInput")).toHaveValue("New profile");
    await openView(page, "tags");
    await expect(dialog(page)).toContainText("重复创建词典");
    await dialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#tagsView [data-active-dictionary-name]")).toHaveText("New profile");
    expect(creates.count()).toBe(1);
    expect((await state(app)).activeDictionaryId).toBe(id);
  });

  test("a failed check cannot present the old list as proof that creation failed", async ({ page }) => {
    const creates = await startCreating(page);
    const reads = await holdRequests(page, "GET", /\/api\/state$/);
    await creates.route(0).abort("failed");
    await reads.reach(1);
    await reads.fail(0);
    await expect(page.locator("#dictionaryManagerList")).toContainText("暂时无法核对新建结果");
    await expect(page.locator("#dictionaryNameInput")).toHaveValue("New profile");
    await page.keyboard.press("Control+s");
    await expect(dialog(page)).toContainText("重复创建词典");
    await page.keyboard.press("Escape");
    expect(creates.count()).toBe(1);
  });

  test("a late list check cannot replace the confirmed retry or its profile", async ({ page, app }) => {
    const creates = await startCreating(page);
    const reads = await holdRequests(page, "GET", /\/api\/state$/);
    await creates.route(0).abort("failed");
    await reads.reach(1);
    const oldList = await reads.route(0).fetch();
    await page.locator("#dictionaryNameInput").fill("Confirmed retry");
    await page.keyboard.press("Control+s");
    await dialog(page).getByRole("button", { name: "仍要新建" }).click();
    await creates.reach(2);
    await creates.pass(1);
    await reads.reach(2);
    await reads.pass(1);
    await expect(toast(page)).toContainText("词典已创建");
    await page.locator("#dictionaryLanguageInput").fill("subsequent edit");
    const finished = page.waitForEvent("requestfinished", (request) => request === reads.route(0).request());
    await reads.route(0).fulfill({ response: oldList });
    await finished;
    await expect(page.locator(".dictionary-manager-card", { hasText: "Confirmed retry" })).toHaveCount(1);
    await expect(page.locator("#dictionaryLanguageInput")).toHaveValue("subsequent edit");
    await expect(page.locator("#dictionaryId")).toHaveValue((await state(app)).activeDictionaryId);
    expect(creates.count()).toBe(2);
  });
});

test("other settings preserve newer tag, IPA keyboard and extension values", async ({ page, app }) => {
  await openView(page, "settings");
  const path = `/api/dictionaries/${app.dictionaryId}/settings` as const;
  const updated = { entryListTagDisplayLimit: 6, ipaKeyboard: ["χ", "ɬ"], extraField: "kept" };
  await api(app, "PUT", path, updated);
  await page.locator("#searchHighlightInput").uncheck();
  const saved = page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(path));
  await page.keyboard.press("Control+s");
  const receipt = await saved;
  expect(receipt.ok()).toBe(true);
  expect((await dictionary(app)).settings).toMatchObject({ ...updated, searchHighlight: false });
  await openView(page, "tags");
  await expect(page.locator("#entryListTagDisplayLimitInput")).toHaveValue("6");
});

test("a missing setting in a successful receipt keeps the draft until a verified read", async ({ page, app }) => {
  await openView(page, "settings");
  const writes = await holdRequests(page, "PUT", /\/settings$/);
  const field = page.locator("#searchHighlightInput");
  await field.uncheck();
  await page.keyboard.press("Control+s");
  await writes.reach(1);
  const route = writes.route(0);
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  const json: SettingsSaveResponse = await response.json();
  expect(json.settings.searchHighlight).toBe(false);
  omitField(json.settings, "searchHighlight");
  await openView(page, "tags");
  await route.fulfill({ response, json });
  await expect(toast(page)).toContainText("保存结果未确认");
  await expect(viewId(page)).toHaveId("settingsView");
  await expect(field).not.toBeChecked();
  expect(await exitPrompt(page)).toBe(true);
  await openView(page, "tags");
  await dialog(page).getByRole("button", { name: "放弃更改" }).click();
  await expect(viewId(page)).toHaveId("tagsView");
  await openView(page, "settings");
  await expect(field).not.toBeChecked();
  expect(writes.count()).toBe(1);
});

test.describe("an uncertain settings update", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 (PUT .*\/settings|GET \/api\/dictionaries\/[^/]+)$/] });

  test("a lost reply keeps an edited switch even when it is returned to the old value", async ({ page, app }) => {
    await openView(page, "settings");
    const writes = await holdRequests(page, "PUT", /\/settings$/);
    const field = page.locator("#searchHighlightInput");
    await field.uncheck();
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const receipt = await writes.route(0).fetch();
    expect(receipt.ok()).toBe(true);
    await openView(page, "tags");
    await writes.route(0).abort("failed");
    await expect(toast(page)).toContainText("保存结果未确认");
    await expect(field).not.toBeChecked();
    expect((await dictionary(app)).settings.searchHighlight).toBe(false);
    await field.check();
    await openView(page, "tags");
    await expect(dialog(page)).toContainText("保存结果未确认");
    await page.keyboard.press("Control+s");
    await writes.reach(2);
    expect(writes.body(1).searchHighlight).toBe(true);
    await writes.pass(1);
    await expect(viewId(page)).toHaveId("tagsView");
    expect((await dictionary(app)).settings.searchHighlight).toBe(true);
  });

  test("discard after a 500 reads back the committed settings and a failed read keeps the draft", async ({ page, app }) => {
    await openView(page, "settings");
    const writes = await holdRequests(page, "PUT", /\/settings$/);
    await page.locator("#searchHighlightInput").uncheck();
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    expect((await writes.route(0).fetch()).ok()).toBe(true);
    await writes.fail(0);
    await expect(toast(page)).toContainText("保存结果未确认");
    const reads = await holdRequests(page, "GET", /\/api\/dictionaries\/[^/]+$/);
    await page.locator("#allowEmptyPronunciationInput").uncheck();
    const saved = await dictionary(app);
    for (const [index, response] of ["error", "partial", "wrong ID", "valid"].entries()) {
      await openView(page, "tags");
      await dialog(page).getByRole("button", { name: "放弃更改" }).click();
      await reads.reach(index + 1);
      await expect(page.locator("#settingsForm")).toHaveJSProperty("inert", true);
      if (response === "valid") {
        await reads.pass(index);
        break;
      }
      if (response === "error") await reads.fail(index);
      if (response === "partial") await reads.route(index).fulfill({ json: { ...saved, settings: null } });
      if (response === "wrong ID") await reads.route(index).fulfill({ json: { ...saved, id: "dict-other" } });
      await expect(page.locator("#settingsForm")).toHaveJSProperty("inert", false);
      await expect(page.locator("#allowEmptyPronunciationInput")).not.toBeChecked();
      await expect(viewId(page)).toHaveId("settingsView");
    }
    await expect(viewId(page)).toHaveId("tagsView");
    await openView(page, "settings");
    await expect(page.locator("#searchHighlightInput")).not.toBeChecked();
    await expect(page.locator("#allowEmptyPronunciationInput")).toBeChecked();
    expect(writes.count()).toBe(1);
    expect((await dictionary(app)).settings.searchHighlight).toBe(false);
  });

  test("a response without the saved module cannot replace the form", async ({ page, app }) => {
    await openView(page, "settings");
    const writes = await holdRequests(page, "PUT", /\/settings$/);
    await page.locator("#searchHighlightInput").uncheck();
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    await openView(page, "tags");
    await writes.route(0).fulfill({ json: { id: app.dictionaryId, updatedAt: new Date().toISOString() } });
    await expect(toast(page)).toContainText("保存结果未确认");
    await expect(viewId(page)).toHaveId("settingsView");
    await expect(page.locator("#searchHighlightInput")).not.toBeChecked();
    expect(writes.count()).toBe(1);
  });
});

test.describe("IPA settings and batch generation", () => {
  test("pre-saving leaves the sandbox usable and asks separately before the rewrite", async ({ page, app }) => {
    await openView(page, "ipa");
    const saves = await holdRequests(page, "PUT", /\/settings\/ipa$/);
    const batches = await holdRequests(page, "POST", /\/entries\/batch$/);
    const form = page.locator("#ipaForm");
    const sandbox = page.locator("#ipaSandboxInput");
    const all = page.locator("#batchIpaAllButton");
    await page.locator("#ipaVowelsInput").fill("a e y");
    await all.click();
    await dialog(page).getByRole("button", { name: "保存并生成" }).click();
    await saves.reach(1);
    await expect(form).toHaveJSProperty("inert", true);
    await page.locator("#batchIpaMissingButton").click();
    await expect(dialog(page)).toBeHidden();
    await sandbox.fill("šax");
    await page.keyboard.press("Control+s");
    expect(saves.count()).toBe(1);
    expect(batches.count()).toBe(0);
    await saves.pass(0);
    await batches.reach(1);
    await expect(sandbox).toBeFocused();
    await expect(sandbox).toHaveValue("šax");
    expect((await dictionary(app)).settings.ipa?.syllable.vowels).toEqual(["a", "e", "y"]);
    expect(batches.body(0)).toEqual({ operation: "generateIpa", mode: "all", dryRun: true });
    await batches.pass(0);
    await expect(dialog(page)).toContainText("覆盖已有发音");
    await dialog(page).getByRole("button", { name: "取消" }).click();
    await expect(dialog(page)).toBeHidden();
    expect(batches.count()).toBe(1);

    await all.click();
    await batches.reach(2);
    await batches.pass(1);
    await dialog(page).getByRole("button", { name: "确认" }).click();
    await batches.reach(3);
    expect(batches.body(2)).toEqual({ operation: "generateIpa", mode: "all" });
    await expect(form).toHaveJSProperty("inert", true);
    await all.click();
    await submitAgain(page, form);
    await openView(page, "tags");
    await expect(form).toBeVisible();
    await batches.pass(2);
    await expect(viewId(page)).toHaveId("tagsView");
    expect(batches.count()).toBe(3);
    expect(saves.count()).toBe(1);
  });

  test("leaving during the settings save cancels the proposed batch", async ({ page }) => {
    await openView(page, "ipa");
    const saves = await holdRequests(page, "PUT", /\/settings\/ipa$/);
    const batches = await holdRequests(page, "POST", /\/entries\/batch$/);
    await page.locator("#ipaVowelsInput").fill("a e y");
    await page.locator("#batchIpaAllButton").click();
    await dialog(page).getByRole("button", { name: "保存并生成" }).click();
    await saves.reach(1);
    await openView(page, "settings");
    await saves.pass(0);
    await expect(viewId(page)).toHaveId("settingsView");
    await expect(dialog(page)).toBeHidden();
    expect(batches.count()).toBe(0);
  });

  test("a preview from before an edit cannot open a rewrite confirmation", async ({ page }) => {
    await openView(page, "ipa");
    const batches = await holdRequests(page, "POST", /\/entries\/batch$/);
    await page.locator("#batchIpaAllButton").click();
    await batches.reach(1);
    await page.locator("#ipaDefaultStressInput").fill("4");
    const preview = page.waitForResponse((response) => response.request() === batches.route(0).request());
    await batches.pass(0);
    await (await preview).finished();
    await openView(page, "tags");
    await expect(dialog(page)).toContainText("IPA 设置中有未保存的更改");
    await page.keyboard.press("Escape");
    await expect(page.locator("#ipaDefaultStressInput")).toHaveValue("4");
    expect(batches.count()).toBe(1);
  });

  test.describe("a refused rewrite", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 400 POST .*\/entries\/batch$|batch_refused/] });
    test("stays on the same form after a failed batch with a pending navigation", async ({ page }) => {
      await openView(page, "ipa");
      const batches = await holdRequests(page, "POST", /\/entries\/batch$/);
      await page.locator("#batchIpaAllButton").click();
      await batches.reach(1);
      await batches.pass(0);
      await dialog(page).getByRole("button", { name: "确认" }).click();
      await batches.reach(2);
      await openView(page, "manager");
      await batches.route(1).fulfill({ status: 400, json: { error: { code: "batch_refused" } } });
      await expect(toast(page)).toContainText("保存失败");
      await expect(viewId(page)).toHaveId("ipaView");
      await page.locator("#ipaVowelsInput").fill("e u");
      await openView(page, "tags");
      await expect(dialog(page)).toContainText("IPA 设置中有未保存的更改");
      expect(batches.count()).toBe(2);
    });
  });
});

for (const pageName of ["settings", "ipa"]) {
  test(pageName + " keeps a saved rule's input, selection and native undo", async ({ page, app }) => {
    await openView(page, pageName);
    const isIpa = pageName === "ipa";
    const form = page.locator(isIpa ? "#ipaForm" : "#settingsForm");
    const writes = await holdRequests(page, "PUT", isIpa ? /\/settings\/ipa$/ : /\/settings$/);
    if (isIpa) {
      // The submitted list skips this empty rule. The following field must
      // keep its own node even when its index changes in the receipt.
      await page.locator("#addIpaMappingButton").click();
      await page.locator("#addIpaMappingButton").click();
      await form.locator('[data-field="from"]').last().fill("xy");
    } else {
      await page.locator("#addSearchNormalizationRuleButton").click();
      await form.locator("[data-search-rule-canonical]").last().fill("z");
    }
    const field = form.locator(isIpa ? '[data-field="to"]' : "[data-search-rule-variants]").last();
    await field.focus();
    await page.keyboard.insertText("alpha");
    await field.evaluate((node: TextControl) => node.setSelectionRange(1, 4, "backward"));
    const live = await field.elementHandle();
    await field.press("Control+s");
    await writes.reach(1);
    await expect(form).toHaveJSProperty("inert", true);
    await writes.pass(0);
    await expect(form).toHaveJSProperty("inert", false);
    const { settings } = await dictionary(app);
    if (isIpa) {
      expect(required(settings.ipa).mappings.at(-1)).toMatchObject({ from: "xy", to: "alpha" });
      await expect(form.locator(".ipa-rule-card")).toHaveCount(required(settings.ipa).mappings.length);
    } else {
      expect(required(settings.search).normalization.customRules.at(-1)).toMatchObject({ canonical: "z", variants: ["alpha"] });
    }
    expect(await live.evaluate((node: TextControl) => [node.isConnected, document.activeElement === node,
      node.selectionStart, node.selectionEnd, node.selectionDirection])).toEqual([true, true, 1, 4, "backward"]);
    expect(await exitPrompt(page)).toBe(false);
    await field.press("Control+z");
    await expect(field).toHaveValue("");
    expect(await exitPrompt(page)).toBe(true);
    await field.press("Control+y");
    await expect(field).toHaveValue("alpha");
    expect(await exitPrompt(page)).toBe(false);
    expect(writes.count()).toBe(1);
  });
}

test.describe("a refused configuration save", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 400 PUT .*\/(settings|settings\/ipa|morphology|meta)$|test_refusal/] });
  for (const spec of forms) {
    test(spec.label + " restores the field, its selection and undo and cancels navigation", async ({ page }) => {
      await openView(page, spec.page);
      const writes = await holdRequests(page, "PUT", spec.url);
      const form = page.locator(spec.form);
      let field: Locator;
      if (spec.page === "settings") {
        await page.locator("#addSearchNormalizationRuleButton").click();
        await form.locator("[data-search-rule-canonical]").last().fill("z");
        field = form.locator("[data-search-rule-variants]").last();
      } else {
        field = page.locator(spec.next);
      }
      const original = await field.inputValue();
      await field.focus();
      await field.selectText();
      const typed = spec.page === "ipa" ? "a,e i" : "draft";
      await page.keyboard.insertText(typed);
      await field.evaluate((el: TextControl) => el.setSelectionRange(1, 4, "backward"));
      const live = await field.elementHandle();
      const top = await page.evaluate(() => window.scrollY);
      await page.keyboard.press("Control+s");
      await writes.reach(1);
      await openView(page, "editor");
      await expect(dialog(page)).toBeHidden();
      await page.evaluate(() => window.scrollTo(0, window.scrollY ? 0 : document.body.scrollHeight));
      await writes.route(0).fulfill({ status: 400, json: { error: { code: "test_refusal" } } });
      await expect(toast(page)).toContainText("保存词典失败");
      await expect(form).toHaveJSProperty("inert", false);
      await expect(field).toHaveValue(typed);
      await expect(field).toBeFocused();
      expect(await live.evaluate((el: TextControl) => [el.isConnected, el.selectionStart, el.selectionEnd, el.selectionDirection, window.scrollY]))
        .toEqual([true, 1, 4, "backward", top]);
      await page.keyboard.press("Control+z");
      await expect(field).toHaveValue(original);
      await page.keyboard.press("Control+y");
      await expect(field).toHaveValue(typed);
      await page.keyboard.press("Control+k");
      await expect(dialog(page)).toBeVisible();
      await page.keyboard.press("Control+s");
      await writes.reach(2);
      await submitAgain(page, form);
      expect(writes.body(1)).toEqual(writes.body(0));
      await writes.pass(1);
      await expect(page.locator("#searchInput")).toBeFocused();
      expect(writes.count()).toBe(2);
    });
  }
});
