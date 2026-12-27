// Deliberately keep the response outstanding past the status indicator.
// The navigator's reserved width must be stable both while the list is
// retained and when the new result replaces it.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, holdRequests } from "./support/app.ts";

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
    const id = await dataAttribute(card, "data-entry-id");
    const pinned = list.locator('[data-entry-id="' + id + '"]').first();
    await pinned.click();
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    await page.locator("#editEntryButton").click();
    await page.locator("#notesInput").fill("keep the list in place");
    const sample = () => pinned.evaluate(async node => {
      const holder = node.closest("#entryList")!;
      const inset = parseFloat(getComputedStyle(holder).getPropertyValue("--edge-fade-size"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        gap: parseFloat(getComputedStyle(holder).paddingRight),
        width: node.getBoundingClientRect().width,
        offset: node.getBoundingClientRect().top - holder.getBoundingClientRect().top - inset,
      };
    });
    await pinned.evaluate(node => {
      const holder = node.closest("#entryList")!;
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

// Changing density must keep the reading position even when the previous
// offset is taller than the new row, or the new top exceeds the old spacers.
async function readingRow(list: Locator) {
  return list.evaluate(async node => {
    const frame = () => new Promise(requestAnimationFrame);
    const started = performance.now();
    const inset = parseFloat(getComputedStyle(node).getPropertyValue("--edge-fade-size"));
    let stable = "", same = 0, since = started;
    while (performance.now() - started < 8000) {
      await frame();
      const bounds = node.getBoundingClientRect();
      const card = [...node.querySelectorAll(".entry-card")].find(item => {
        const box = item.getBoundingClientRect();
        return box.bottom > bounds.top + inset + 0.5 && box.top < bounds.bottom;
      });
      const rect = card?.getBoundingClientRect();
      const id = card?.getAttribute("data-entry-id");
      const key = JSON.stringify([id, node.scrollHeight, node.scrollTop, rect?.top, rect?.bottom]);
      if (!id || !rect || key !== stable) {
        same = 0;
        since = performance.now();
        stable = key;
      } else if (++same >= 4 && performance.now() - since >= 120) {
        return { id, top: rect.top - bounds.top, tail: rect.bottom - bounds.top - inset };
      }
    }
    throw new Error("No steady visible card: " + stable);
  });
}

async function changeDensity(page: Page, density: string) {
  await page.locator("#skinToggleButton").click();
  await page.locator('[data-density-option="' + density + '"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-density", density);
  await expect(page.locator("#skinPickerMenu")).toBeHidden();
}

for (const roots of [false, true]) {
  const name = roots ? "root" : "entry";
  test("shrinking a partly read " + name + " card keeps its visible tail", async ({ page }) => {
    const list = page.locator("#entryList");
    if (roots) {
      await page.locator("#rootModeToggleButton").click();
      await expect(list.locator(".root-entry-group").first()).toBeVisible();
    }
    await changeDensity(page, "comfortable");
    await page.waitForLoadState("networkidle");
    const id = await list.locator(".entry-card").nth(4).evaluate(card => {
      const holder = card.closest("#entryList")!;
      const inset = parseFloat(getComputedStyle(holder).getPropertyValue("--edge-fade-size"));
      holder.scrollTop += card.getBoundingClientRect().bottom - holder.getBoundingClientRect().top - inset - 18;
      return card.dataset.entryId;
    });
    const before = await readingRow(list);
    expect(before.id).toBe(id);
    expect(Math.abs(before.tail - 18)).toBeLessThan(2);
    await changeDensity(page, "compact");
    const after = await readingRow(list);
    expect(after.id).toBe(id);
    expect(after.tail).toBeGreaterThanOrEqual(before.tail - 2);
  });

  test("enlarging the " + name + " list beyond the old scroll height keeps a deep anchor", async ({ page }) => {
    const list = page.locator("#entryList");
    if (roots) {
      await page.locator("#rootModeToggleButton").click();
      await expect(list.locator(".root-entry-group").first()).toBeVisible();
    }
    await changeDensity(page, "compact");
    await page.waitForLoadState("networkidle");
    const oldHeight = await list.evaluate(node => {
      node.scrollTop = node.scrollHeight * 0.88;
      return node.scrollHeight;
    });
    const before = await readingRow(list);
    await changeDensity(page, "comfortable");
    const after = await readingRow(list);
    expect(after.id).toBe(before.id);
    expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(oldHeight);
  });
}
