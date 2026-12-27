import type { Request } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, getEntry } from "./support/app.ts";

for (const [drawer, trigger] of [["appNav", "mobileNavButton"], ["entryBrowser", "mobileEntryListButton"]]) {
  test("mobile " + drawer + " keeps save and Tab out of a covered edit and returns focus", async ({ page, app }) => {
    await page.setViewportSize({ width: 375, height: 640 });
    const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
    const original = await getEntry(app, id);
    await page.locator("#editEntryButton").click();
    await page.locator("#lemmaInput").fill("coverededit");
    const writes: Request[] = [];
    page.on("request", item => {
      if (item.method() === "PUT" && item.url().endsWith("/entries/" + id)) writes.push(item);
    });
    const panel = page.locator("#" + drawer);
    const button = page.locator("#" + trigger);
    await button.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Control+s");
    // Run native key handlers and let any synchronous form submission settle.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    expect(writes).toHaveLength(0);
    expect(await panel.evaluate(node => node.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(button).toBeFocused();
    await expect(page.locator("#lemmaInput")).toHaveValue("coverededit");
    expect((await getEntry(app, id)).lemma).toBe(original.lemma);
    const done = page.waitForResponse(item => item.request().method() === "PUT" && item.url().endsWith("/entries/" + id));
    await page.locator("#lemmaInput").press("Control+s");
    await done;
    await expect(page.locator("#displayLemma")).toHaveText("coverededit");
    expect((await getEntry(app, id)).lemma).toBe("coverededit");
    expect(writes).toHaveLength(1);
  });
}

test("wide navigation choice survives rail and drawer breakpoints in both directions", async ({ page }) => {
  const shell = page.locator("#appShell");
  const collapse = page.locator("#navCollapseButton");
  const resize = (width: number) => page.setViewportSize({ width, height: 760 });
  await resize(1280);
  await expect(shell).toHaveAttribute("data-nav-state", "expanded");
  await collapse.click();
  await expect(shell).toHaveAttribute("data-nav-state", "rail");
  await resize(800);
  await expect(collapse).toBeHidden();
  await expect(shell).toHaveAttribute("data-nav-state", "rail");
  await resize(799);
  await expect(shell).toHaveAttribute("data-nav-state", "drawer");
  await page.locator("#mobileNavButton").click();
  await expect(shell).toHaveAttribute("data-nav-drawer", "open");
  await resize(1366);
  await expect(shell).toHaveAttribute("data-nav-state", "rail");
  await expect(shell).toHaveAttribute("data-nav-drawer", "closed");
  await expect(page.locator("#mobileDrawerBackdrop")).toBeHidden();
  await collapse.click();
  await resize(1080);
  await expect(shell).toHaveAttribute("data-nav-state", "rail");
  await resize(1280);
  await expect(shell).toHaveAttribute("data-nav-state", "expanded");
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
});
