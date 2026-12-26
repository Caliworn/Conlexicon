// Deliberately keep the response outstanding past the status indicator.
// The navigator's reserved width must be stable both while the list is
// retained and when the new result replaces it.
const { test, expect } = require("./support/fixtures");
const { holdRequests } = require("./support/app");

test.use({ entryCount: 3000 });

for (const roots of [false, true]) {
  const name = roots ? "root" : "entry";
  test("a slow save refresh preserves the " + name + " rail and row at the fade boundary", async ({ page }) => {
    const list = page.locator("#entryList");
    const groups = list.locator(".root-entry-group");
    await page.locator("#rootModeToggleButton").click();
    await expect(groups.first()).toBeVisible();
    if (!roots) {
      await page.locator("#rootModeToggleButton").click();
      await expect(groups).toHaveCount(0);
    }
    await page.waitForLoadState("networkidle");
    const card = list.locator(".entry-card").nth(4);
    const id = await card.getAttribute("data-entry-id");
    const pinned = list.locator('[data-entry-id="' + id + '"]').first();
    await pinned.click();
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    await page.locator("#editEntryButton").click();
    await page.locator("#notesInput").fill("keep the list in place");
    const sample = () => pinned.evaluate(async node => {
      const holder = node.closest("#entryList");
      const inset = parseFloat(getComputedStyle(holder).getPropertyValue("--edge-fade-size"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        gap: parseFloat(getComputedStyle(holder).paddingRight),
        width: node.getBoundingClientRect().width,
        offset: node.getBoundingClientRect().top - holder.getBoundingClientRect().top - inset,
      };
    });
    await pinned.evaluate(node => {
      const holder = node.closest("#entryList");
      const inset = parseFloat(getComputedStyle(holder).getPropertyValue("--edge-fade-size"));
      holder.scrollTop += node.getBoundingClientRect().top - holder.getBoundingClientRect().top - inset;
    });
    await expect.poll(async () => Math.abs((await sample()).offset)).toBeLessThanOrEqual(1);
    const before = await sample();
    const held = await holdRequests(page, "GET", roots ? /\/root-groups$/ : /\/entries$/);
    await page.keyboard.press("Control+s");
    await held.reach(1);
    const indicator = page.locator("#entryListUpdateOverlay");
    await expect(indicator).toBeVisible();
    const during = await sample();
    await held.pass(0);
    await expect(indicator).toBeHidden();
    await page.waitForLoadState("networkidle");
    const after = await sample();
    for (const stage of [during, after]) {
      expect(stage.gap).toBe(before.gap);
      expect(stage.width).toBe(before.width);
      expect(Math.abs(stage.offset - before.offset)).toBeLessThanOrEqual(2);
    }
  });
}
