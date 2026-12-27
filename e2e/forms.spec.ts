// The configuration forms: other settings, IPA, morphology functions and language docs. Each
// saves on its button or Ctrl+S and asks before leaving with unsaved changes (APP_SHELL_SPEC.md,
// "未保存检查"). Saved values are read back through the API; the docs auto-save is covered in
// autosave.spec.ts.
import { required } from "../scripts/test-assertions.mts";
import type { Locator, Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { api, compositionKey, openView, putSettings, reloadApp } from "./support/app.ts";

const confirmDialog = (page: Page) => page.getByRole("dialog", { name: "确认操作" });
const toast = (page: Page, text: string | RegExp) => page.locator(".toast").filter({ hasText: text });

function dictionary(app: TestServer) {
  return api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
}

function waitForSave(page: Page, method: string, suffix: string) {
  return page.waitForResponse((response) => response.request().method() === method
    && new URL(response.url()).pathname.endsWith(suffix) && response.ok());
}

function shownOrder(list: Locator, attribute: string) {
  return list.locator(".tool-order-card").evaluateAll((cards, name) => cards.map((card) => card.getAttribute(name)), attribute);
}

test.describe("other settings", () => {
  test("saving writes the switches and selects", async ({ page, app }) => {
    await openView(page, "settings");
    const form = page.locator("#settingsForm");

    await form.getByRole("button", { name: "保存配置" }).click();
    await expect(toast(page, "没有需要保存的更改")).toBeVisible();

    await page.locator("#searchHighlightInput").uncheck();
    await page.locator("#allowEmptyPronunciationInput").uncheck();
    await page.locator("#docsAutoSaveInput").check();
    await page.locator("#savePartialOnSwitchInput").selectOption("save");
    const saved = waitForSave(page, "PUT", "/settings");
    await form.getByRole("button", { name: "保存配置" }).click();
    await saved;
    await expect(toast(page, "词典配置已保存")).toBeVisible();

    const { settings } = await dictionary(app);
    expect(settings).toMatchObject({
      searchHighlight: false,
      allowEmptyPronunciation: false,
      docsAutoSave: true,
      partialEditPageSwitchAction: "save",
    });
  });

  test("a saved setting changes what the editor accepts", async ({ page }) => {
    await openView(page, "settings");
    await page.locator("#allowEmptyPronunciationInput").uncheck();
    const saved = waitForSave(page, "PUT", "/settings");
    await page.keyboard.press("Control+s");
    await saved;

    await openView(page, "editor");
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#pronunciationInput").fill("");
    await page.getByRole("button", { name: "保存词条" }).click();
    await expect(toast(page, "请填写发音")).toBeVisible();
    await expect(page.locator("#lemmaInput")).toBeVisible();
  });

  test("turning every search field off is refused", async ({ page }) => {
    await openView(page, "settings");
    let writes = 0;
    page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().endsWith("/settings")) writes += 1;
    });
    for (const box of await page.locator("[data-search-enabled]").all()) {
      await box.uncheck();
    }
    await page.locator("#settingsForm").getByRole("button", { name: "保存配置" }).click();
    await expect(toast(page, "请至少启用一个搜索字段。")).toBeVisible();
    expect(writes).toBe(0);
  });

  test("Alt+arrows reorder the sections and the tools, and the order is saved", async ({ page, app }) => {
    await openView(page, "settings");
    const sections = page.locator("#entrySectionOrderList");
    const tools = page.locator("#toolNavOrderList");
    const sectionsBefore = await shownOrder(sections, "data-entry-section");
    const toolsBefore = await shownOrder(tools, "data-view");

    await sections.locator(".tool-order-card").first().focus();
    expect(await compositionKey(sections.locator(".tool-order-card").first(), "ArrowDown", { altKey: true })).toBe(false);
    expect(await shownOrder(sections, "data-entry-section")).toEqual(sectionsBefore);
    await page.keyboard.press("Alt+ArrowDown");
    await expect(sections.locator(".tool-order-card").nth(1)).toBeFocused();
    await tools.locator(".tool-order-card").first().focus();
    await page.keyboard.press("Alt+ArrowDown");
    const sectionsAfter = [sectionsBefore[1], sectionsBefore[0], ...sectionsBefore.slice(2)];
    const toolsAfter = [toolsBefore[1], toolsBefore[0], ...toolsBefore.slice(2)];
    expect(await shownOrder(sections, "data-entry-section")).toEqual(sectionsAfter);
    expect(await shownOrder(tools, "data-view")).toEqual(toolsAfter);

    const saved = waitForSave(page, "PUT", "/settings");
    await page.locator("#settingsForm").getByRole("button", { name: "保存配置" }).click();
    await saved;
    const { settings } = await dictionary(app);
    expect(required(settings.entrySectionOrder).slice(0, sectionsAfter.length)).toEqual(sectionsAfter);
    expect(required(settings.toolNavOrder).slice(0, toolsAfter.length)).toEqual(toolsAfter);
    const nav = await page.locator(".tool-button[data-view]").evaluateAll((buttons) => buttons.map((button) => button.dataset.view));
    expect(nav.filter((view) => view !== undefined && toolsAfter.includes(view))).toEqual(toolsAfter);

    await page.locator("#toolNavOrderResetButton").click();
    expect(await shownOrder(tools, "data-view")).toEqual(toolsBefore);
  });
});

test.describe("IPA", () => {
  test("a mapping is added, saved and used by the sandbox", async ({ page, app }) => {
    await openView(page, "ipa");
    const rules = page.locator("#ipaMappingList .ipa-rule-card");
    const count = await rules.count();

    await page.getByRole("button", { name: "添加映射" }).click();
    await expect(rules).toHaveCount(count + 1);
    await expect(rules.last().getByRole("textbox", { name: "输入" })).toBeFocused();
    await rules.last().getByRole("textbox", { name: "输入" }).fill("x");
    await rules.last().getByRole("textbox", { name: "输出" }).fill("χ");
    const saved = waitForSave(page, "PUT", "/settings/ipa");
    await page.locator("#ipaForm").getByRole("button", { name: "保存配置" }).click();
    await saved;
    await expect(toast(page, "IPA 设置已保存")).toBeVisible();
    const { settings } = await dictionary(app);
    expect(required(settings.ipa).mappings.at(-1)).toMatchObject({ from: "x", to: "χ" });

    await page.locator("#ipaSandboxInput").fill("šax");
    await expect(page.locator("#ipaSandboxFinal")).toContainText("ʃaχ");
  });

  test("a rule is removed and moved with Alt+arrows before saving", async ({ page, app }) => {
    const before = required((await dictionary(app)).settings.ipa).mappings;
    await openView(page, "ipa");
    const rules = page.locator("#ipaMappingList .ipa-rule-card");

    await rules.first().getByRole("button", { name: /调整规则顺序/ }).focus();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(rules.nth(1).getByRole("button", { name: /调整规则顺序/ })).toBeFocused();
    await rules.last().getByRole("button", { name: "删除规则" }).click();
    await expect(rules).toHaveCount(before.length - 1);

    const saved = waitForSave(page, "PUT", "/settings/ipa");
    await page.keyboard.press("Control+s");
    await saved;
    const after = required((await dictionary(app)).settings.ipa).mappings;
    expect(after.map((rule) => rule.from)).toEqual([before[1], before[0], ...before.slice(2, -1)].map((rule) => rule.from));
  });

  test("a default stress that is not an integer is refused", async ({ page, app }) => {
    const before = required((await dictionary(app)).settings.ipa).defaultStress;
    await openView(page, "ipa");
    await page.locator("#ipaDefaultStressInput").fill("x");
    await page.locator("#ipaForm").getByRole("button", { name: "保存配置" }).click();
    await expect(toast(page, "默认重音必须是整数")).toBeVisible();
    expect(required((await dictionary(app)).settings.ipa).defaultStress).toBe(before);
  });

  test("filling missing pronunciations asks first and fills them", async ({ page, app }) => {
    const { entry } = await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
      entry: { lemma: "šaq", pronunciation: "", tags: ["n"], definitions: [] },
    });
    await page.reload();
    await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
    await openView(page, "ipa");

    await page.getByRole("button", { name: "补全空发音" }).click();
    await expect(confirmDialog(page)).toContainText("将为当前词典所有尚未填写发音且有词形的词条生成发音。");
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries/${entry.id}`)).pronunciation).toBe("");

    await page.getByRole("button", { name: "补全空发音" }).click();
    await confirmDialog(page).getByRole("button", { name: "确认" }).click();
    await expect(toast(page, /已更新发音 \d+/)).toBeVisible();
    expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries/${entry.id}`)).pronunciation).toContain("ʃaʔ");
  });

  test("batch generation with unsaved settings offers to save them first", async ({ page, app }) => {
    await openView(page, "ipa");
    await page.locator("#ipaVowelsInput").fill("a e i o u ə y");
    await page.getByRole("button", { name: "重写全部发音" }).click();
    const dialog = page.getByRole("dialog", { name: "自动 IPA" });
    await expect(dialog).toContainText("当前 IPA 设置有未保存更改。");
    await expect(dialog.getByRole("button", { name: "保存并生成" })).toBeVisible();
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(page.locator("#ipaVowelsInput")).toHaveValue("a e i o u ə y");
    expect(required((await dictionary(app)).settings.ipa).syllable.vowels).not.toContain("y");
  });
});

test("morphology functions save their objects", async ({ page, app }) => {
  await openView(page, "morphology-functions");
  const form = page.locator("#morphologyFunctionsForm");

  await form.getByRole("button", { name: "保存配置" }).click();
  await expect(toast(page, "没有需要保存的更改")).toBeVisible();

  await page.locator("#morphologyLeftVObjectsInput").fill("a, e");
  await page.locator("#morphologyRightVObjectsInput").fill("o");
  const saved = waitForSave(page, "PUT", "/morphology");
  await form.getByRole("button", { name: "保存配置" }).click();
  await saved;
  await expect(toast(page, "词典配置已保存")).toBeVisible();
  const { morphology } = await dictionary(app);
  expect(morphology.functions).toMatchObject({ leftV: ["a", "e"], rightV: ["o"] });
});

test.describe("language docs", () => {
  // The generated dictionary saves the docs automatically; these tests save by hand.
  test.beforeEach(async ({ page, app }) => {
    await putSettings(app, { docsAutoSave: false });
    await reloadApp(page);
  });

  test("the preview follows the text and the modes show one side or both", async ({ page }) => {
    await openView(page, "docs");
    const input = page.locator("#docsMarkdownInput");
    const preview = page.locator("#docsPreview");

    await input.fill("# Grammar\n\nSome *text*.");
    await expect(preview.getByRole("heading", { name: "Grammar" })).toBeVisible();
    await expect(preview.locator("em")).toHaveText("text");

    await page.getByRole("radio", { name: "编辑" }).click();
    await expect(input).toBeVisible();
    await expect(preview).toBeHidden();
    await page.getByRole("radio", { name: "查看" }).click();
    await expect(input).toBeHidden();
    await expect(preview).toBeVisible();
    await page.getByRole("radio", { name: "分栏" }).click();
    await expect(input).toBeVisible();
    await expect(preview).toBeVisible();
  });

  test("the preview keeps reconstructed forms, code and whole link addresses", async ({ page }) => {
    await openView(page, "docs");
    const preview = page.locator("#docsPreview");

    await page.locator("#docsMarkdownInput").fill([
      "Reflexes of *kʷe and *dʰeh₁ differ.",
      "",
      "Template `C*V*`, see [Foo](https://en.wikipedia.org/wiki/Foo_(bar)).",
      "",
      "<b>raw</b> [local](notes.md) **bold**",
    ].join("\n"));
    const paragraphs = preview.locator("p");
    await expect(paragraphs.nth(0)).toHaveText("Reflexes of *kʷe and *dʰeh₁ differ.");
    await expect(paragraphs.nth(0).locator("em")).toHaveCount(0);
    await expect(preview.locator("code")).toHaveText("C*V*");
    const link = preview.getByRole("link", { name: "Foo" });
    await expect(link).toHaveAttribute("href", "https://en.wikipedia.org/wiki/Foo_(bar)");
    await expect(link).toHaveAttribute("target", "_blank");
    // Raw HTML shows as text and only http or https addresses become links.
    await expect(paragraphs.nth(2)).toContainText("<b>raw</b> [local](notes.md)");
    await expect(preview.getByRole("link")).toHaveCount(1);
    await expect(preview.locator("strong")).toHaveText("bold");
  });

  test("the preview shows tables and numbered lists", async ({ page }) => {
    await openView(page, "docs");
    const preview = page.locator("#docsPreview");

    await page.locator("#docsMarkdownInput").fill("| Case | Ending |\n|---|---|\n| nom | -s |\n\n1. first\n2. second");
    await expect(preview.getByRole("columnheader", { name: "Ending" })).toBeVisible();
    await expect(preview.getByRole("cell", { name: "-s" })).toBeVisible();
    await expect(preview.locator("ol > li")).toHaveText(["first", "second"]);
  });

  test("saving by button and by Ctrl+S", async ({ page, app }) => {
    await openView(page, "docs");
    const input = page.locator("#docsMarkdownInput");

    await input.fill("first version");
    let saved = waitForSave(page, "PUT", "/docs");
    await page.getByRole("button", { name: "保存文档" }).click();
    await saved;
    await expect(toast(page, "文档已保存")).toBeVisible();
    expect((await dictionary(app)).docs.markdown).toBe("first version");

    await input.fill("second version");
    saved = waitForSave(page, "PUT", "/docs");
    await page.keyboard.press("Control+s");
    await saved;
    expect((await dictionary(app)).docs.markdown).toBe("second version");
  });
});

// Every form asks before leaving with unsaved changes; cancel keeps the input.
const LEAVING: [string, string, string, string, (field: Locator) => Promise<void>][] = [
  ["other settings", "settings", "#searchHighlightInput", "其他设置中有未保存的更改。", (field) => field.uncheck()],
  ["IPA", "ipa", "#ipaVowelsInput", "IPA 设置中有未保存的更改。", (field) => field.fill("a e i")],
  ["morphology functions", "morphology-functions", "#morphologyLeftVObjectsInput", "自动形态学中有未保存的更改。", (field) => field.fill("a")],
  ["language docs", "docs", "#docsMarkdownInput", "语言文档中有未保存的更改。", (field) => field.fill("draft")],
];

for (const [name, view, selector, message, change] of LEAVING) {
  test(`leaving ${name} with unsaved changes asks first`, async ({ page, app }) => {
    await putSettings(app, { docsAutoSave: false });
    await reloadApp(page);
    await openView(page, view);
    const field = page.locator(selector);
    await change(field);
    const value = await field.evaluate((element: HTMLInputElement) => (element.type === "checkbox" ? String(element.checked) : element.value));

    await openView(page, "tags");
    await expect(confirmDialog(page)).toContainText(message);
    await confirmDialog(page).getByRole("button", { name: "取消" }).click();
    await expect(page.locator(".view.active")).not.toHaveId("tagsView");
    expect(await field.evaluate((element: HTMLInputElement) => (element.type === "checkbox" ? String(element.checked) : element.value))).toBe(value);

    await openView(page, "tags");
    await confirmDialog(page).getByRole("button", { name: "放弃更改" }).click();
    await expect(page.locator("#tagsView")).toHaveClass(/\bactive\b/);
  });
}
