// An index request initiated by a dictionary operation may finish after a
// more recent preference write, even if the preferred values have been saved.
import { test, expect } from "./support/fixtures.ts";
import { type TextControl, api, openView, holdRequests } from "./support/app.ts";

declare global {
  interface Window { editingLemma: TextControl }
}

test("a delayed dictionary refresh cannot undo a later saved language and skin", async ({ page, app }) => {
  await openView(page, "manager");
  const reads = await holdRequests(page, "GET", /\/api\/state$/);
  await page.locator("#addDictionaryButton").click();
  await page.locator("#dictionaryNameInput").fill("After");
  await page.locator("#dictionaryForm").getByRole("button", { name: "保存配置" }).click();
  await reads.reach(1);
  const old = await reads.route(0).fetch();
  expect(await old.json()).toMatchObject({ uiSkin: "classic", uiLanguage: "zh" });
  await page.locator("#languageToggleButton").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#languageToggleButton")).toBeEnabled();
  await page.locator("#skinToggleButton").click();
  await page.locator('[data-skin-option="layered-glass"]').click();
  await expect(page.locator("#skinPickerMenu")).toBeHidden();
  const saved = await api(app, "GET", "/api/state");
  expect(saved).toMatchObject({ uiLanguage: "en", uiSkin: "layered-glass" });
  await reads.route(0).fulfill({ response: old });
  await expect(page.locator("#dictionaryForm")).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator("#dictionaryNameInput")).toHaveValue("After");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("body")).toHaveAttribute("data-ui-skin", "layered-glass");
  await expect(page.locator("#languageToggleButton")).toHaveAccessibleName("中文");
  expect(reads.count()).toBe(1);
});

test("automatic density follows both desktop boundaries without replacing an active input", async ({ page }) => {
  const lemma = page.locator("#lemmaInput");
  await page.locator("#editEntryButton").click();
  await lemma.fill("sample");
  await lemma.press("End");
  await page.keyboard.insertText("s");
  await lemma.evaluate((input: TextControl) => {
    window.editingLemma = input;
    input.setSelectionRange(1, 4, "backward");
  });
  const resize = async (width: number, height: number, density: "compact" | "comfortable") => {
    await page.setViewportSize({ width, height });
    await expect(page.locator("body")).toHaveAttribute("data-density", density);
    await expect(lemma).toBeFocused();
    expect(await lemma.evaluate((input: TextControl) => [
      input === window.editingLemma, input.value, input.selectionStart, input.selectionEnd, input.selectionDirection,
    ])).toEqual([true, "samples", 1, 4, "backward"]);
  };
  await resize(1280, 921, "comfortable");
  await resize(1280, 920, "compact");
  await resize(799, 610, "comfortable");
  await resize(800, 610, "compact");
  await page.keyboard.press("Control+z");
  await expect(lemma).toHaveValue("sample");
});

test("opening appearance after a scroll ignores its late event, then closes on a new scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 610 });
  const button = page.locator("#skinToggleButton");
  const picker = page.locator("#skinPickerMenu");
  await button.click();
  await picker.locator('[data-density-option="comfortable"]').click();
  await expect(picker).toBeHidden();
  await expect(button).toBeEnabled();
  // Returning focus or bringing the trigger into view can move the page
  // before the opening click. The browser emits scroll on the next frame.
  const moved = await button.evaluate((trigger: HTMLElement) => {
    const before = window.scrollY;
    window.scrollBy({ top: before > 12 ? -10 : 10, behavior: "instant" });
    trigger.click();
    return window.scrollY !== before;
  });
  expect(moved).toBe(true);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(picker).toBeVisible();
  await expect(picker.locator('[data-skin-option="classic"]')).toBeFocused();
  await page.evaluate(() => window.scrollBy({ top: window.scrollY > 12 ? -10 : 10, behavior: "instant" }));
  await expect(picker).toBeHidden();
  await button.click();
  await picker.locator('[data-density-option="compact"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-density", "compact");
});

test("keyboard changes and reopening the appearance picker keep one tab stop and persist", async ({ page, app }) => {
  const button = page.locator("#skinToggleButton");
  const picker = page.locator("#skinPickerMenu");
  const classic = picker.locator('[data-skin-option="classic"]');
  const end = picker.locator('[data-density-option="comfortable"]');
  await expect(button).toHaveAccessibleName(/经典皮肤/);
  await button.press("Enter");
  await expect(classic).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(end).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(button).toBeFocused();
  await page.keyboard.press("Space");
  await expect(classic).toBeFocused();
  await expect(picker.locator('[tabindex="0"]')).toHaveCount(1);
  await expect(classic).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(button).toBeFocused();
  await expect(page.locator("body")).toHaveAttribute("data-density", "comfortable");
  expect((await api(app, "GET", "/api/state")).uiDensity).toBe("comfortable");
  const theme = page.locator("#themeToggleButton");
  await expect(theme).toHaveAccessibleName("暗黑模式");
  await expect(theme).toHaveAttribute("data-theme-state", "light");
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  await expect(theme).toHaveAttribute("data-theme-state", "dark");
  await expect(theme).toHaveAccessibleName("暗黑模式");
  await expect(theme).toHaveAttribute("aria-busy", "false");
  await page.reload();
  await expect(page.locator("#entryList .entry-card").first()).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/\bdark-theme\b/);
  await expect(page.locator("body")).toHaveAttribute("data-density", "comfortable");
});

test.describe("a refused preference change", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 400 PUT \/api\/preferences$|^Error: test refusal\n\s+at readResponse\b/] });

  test("rolls back only its own field and cannot steal a live caret from a later action", async ({ page, app }) => {
    const writes = await holdRequests(page, "PUT", /\/api\/preferences$/);
    const button = page.locator("#skinToggleButton");
    const picker = page.locator("#skinPickerMenu");
    await button.click();
    await picker.locator('[data-skin-option="liquid-glass"]').click();
    await writes.reach(1);
    expect(writes.body(0)).toEqual({ uiSkin: "liquid-glass" });
    await expect(button).toBeDisabled();
    await expect(page.locator("body")).toHaveAttribute("data-ui-skin", "liquid-glass");
    await page.locator("#languageToggleButton").click();
    await writes.reach(2);
    expect(writes.body(1)).toEqual({ uiLanguage: "en" });
    await writes.pass(1);
    await expect(page.locator("#languageToggleButton")).toBeEnabled();
    await expect(picker).toBeHidden();
    const search = page.locator("#searchInput");
    await search.fill("ker");
    await search.press("ArrowLeft");
    await writes.refuse(0);
    await expect(button).toBeEnabled();
    await expect(page.locator("#toast")).toContainText("Failed to save the interface skin");
    await expect(search).toBeFocused();
    expect(await search.evaluate((node: TextControl) => node.selectionStart)).toBe(2);
    await expect(button).toHaveAccessibleName(/Classic Skin/);
    await expect(page.locator("body")).not.toHaveAttribute("data-ui-skin");
    expect(await api(app, "GET", "/api/state")).toMatchObject({ uiSkin: "classic", uiLanguage: "en" });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("conlexicon:ui-preferences")!) as unknown))
      .toMatchObject({ uiSkin: "classic" });
    expect(writes.count()).toBe(2);
  });
});
