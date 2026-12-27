// CSS chooses the foremost visible body layer. Rendering inside a
// display:contents application root changes selector matching even if all
// elements still have the same box. Compare the painted properties.
import type { Locator } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { putPreferences, reloadApp } from "./support/app.ts";

async function material(panel: Locator, active: boolean) {
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("backdrop-filter", active ? /(?:blur|url)\(/ : "none");
  await expect(panel).toHaveCSS("background-image", active ? /acrylic-grain-(?:light|dark|winui)\.png/ : "none");
}

for (const kind of ["network", "quick"]) {
  test("layered glass keeps acrylic on just the top " + kind + " panel", async ({ page, app }) => {
    await putPreferences(app, { uiSkin: "layered-glass", uiTheme: kind === "quick" ? "dark" : "light" });
    await reloadApp(page);
    const quick = kind === "quick";
    if (quick) await page.keyboard.press("Control+Enter");
    else await page.locator("#openLexicalNetworkButton").click();
    const active = page.locator(quick ? "#quickEntryPanel" : "#lexicalNetworkPanel");
    await material(active, true);
    await expect(page.locator(".app-nav")).toHaveCSS("backdrop-filter", "none");
    if (quick) {
      const field = active.getByRole("textbox", { name: "词形", exact: true });
      await field.fill("acrýlic");
      await page.keyboard.press("Escape");
      const confirm = page.locator("#confirmDialog .confirm-panel");
      await material(confirm, true);
      await material(active, false);
      await page.keyboard.press("Escape");
      await expect(confirm).toBeHidden();
      await material(active, true);
      await expect(field).toHaveValue("acrýlic");
    }
    await page.emulateMedia({ forcedColors: "active" });
    await material(active, false);
    await page.emulateMedia({ forcedColors: "none" });
    await material(active, true);
    await page.keyboard.press("Escape");
    if (quick) await page.locator("#confirmAlternateButton").click();
    await expect(active).toBeHidden();
  });
}
