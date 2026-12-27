// Opens every page under each skin. The fixture fails the test on any page error, so this
// catches a page or component that refers to a name it does not have, on its first render.
import { test, expect } from "./support/fixtures.ts";
import { expectAppearance, openView, putPreferences } from "./support/app.ts";

const PAGES = [
  ["docs", "#docsView"],
  ["corpus", "#corpusView"],
  ["analysis", "#analysisView"],
  ["quality", "#qualityView"],
  ["ipa", "#ipaView"],
  ["tags", "#tagsView"],
  ["morphology-functions", "#morphologyFunctionsView"],
  ["morphology-tables", "#morphologyTablesView"],
  ["settings", "#settingsView"],
  ["manager", "#dictionaryManagerView"],
  ["editor", "#editorView"],
];

const APPEARANCES = [
  { uiSkin: "classic", uiTheme: "light", uiLanguage: "zh" },
  { uiSkin: "layered-glass", uiTheme: "dark", uiLanguage: "zh" },
  { uiSkin: "liquid-glass", uiTheme: "light", uiLanguage: "en" },
] as const;

for (const preferences of APPEARANCES) {
  test(`every page opens: ${preferences.uiSkin}, ${preferences.uiTheme}, ${preferences.uiLanguage}`, async ({ page, app }) => {
    await putPreferences(app, preferences);
    await page.reload();
    await expectAppearance(page, preferences);
    await expect(page.locator("html")).toHaveAttribute("lang", preferences.uiLanguage === "zh" ? "zh-CN" : "en");
    await expect(page.locator("#entryList .entry-card").first()).toBeVisible();

    for (const [view, panel] of PAGES) {
      await openView(page, view);
      await expect(page.locator(panel)).toHaveClass(/\bactive\b/);
      await expect(page.locator(panel)).toBeVisible();
    }
  });
}
