// A floating panel belongs to its triggering drawer even when teleported to
// the body. Tab must reach its fields in order before returning to the list.
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, openView } from "./support/app.ts";

for (const kind of ["SearchConfig", "Filter"]) {
  test("a narrow entry drawer permits Tab inside its " + kind + " panel", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 610 });
    await page.locator("#mobileEntryListButton").click();
    const drawer = page.locator("#entryBrowser");
    const trigger = drawer.locator("#entry" + kind + "Button");
    await trigger.click();
    const panel = page.locator("#entry" + kind + "Menu");
    const fields = panel.locator('input:enabled,button:enabled:not([tabindex="-1"])');
    await expect(fields.first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(fields.nth(1)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(fields.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  });
}

test("the Markdown editor and keyboard-reorderable rows expose a name in both languages", async ({ page }) => {
  for (const language of ["zh-CN", "en"]) {
    if (language === "en") await page.locator("#languageToggleButton").click();
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    await openView(page, "docs");
    await expect(page.locator("#docsMarkdownInput")).toHaveAccessibleName(
      language === "en" ? /Language Docs.*Markdown/ : /语言文档.*Markdown/,
    );
    await openView(page, "settings");
    const card = page.locator('.tool-order-card[role="listitem"]');
    await expect(card.first()).toBeVisible();
    for (const item of await card.all()) {
      await expect(item).toHaveAccessibleName(await item.locator("strong").innerText());
    }
    await openView(page, "tags");
    const row = page.locator(".tag-row[data-tag]");
    await expect(row.first()).toBeVisible();
    for (const item of await row.all()) {
      await expect(item).toHaveAccessibleName(await dataAttribute(item, "data-tag"));
    }
  }
});
