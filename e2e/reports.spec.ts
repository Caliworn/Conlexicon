// The analysis and quality pages lead to entries: a figure or issue list opens the matching
// entries as a filter on the entry list, and an issue's entry opens that entry
// (docs/APP_SHELL_SPEC.md 5.3). The link to the tags page is covered in tags.spec.ts.
import { required } from "../scripts/test-assertions.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, openView } from "./support/app.ts";

const entryCards = (page: Page) => page.locator("#entryList .entry-card");
const filterLabel = (page: Page) => page.locator("#activeFilterLabel");
const listCount = (page: Page) => page.locator("#entryListStatusCount");

// The list renders only the rows in view; the status line gives the total.
async function expectFilteredList(page: Page, count: number) {
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  await expect(filterLabel(page)).toBeVisible();
  await expect(listCount(page)).toHaveText(new RegExp(`(^|\\D)${count}(\\D|$)`));
  await expect(listCount(page)).not.toHaveAttribute("data-stale");
}

test.describe("analysis", () => {
  test("a figure opens its entries as a filter, and clearing it restores the list", async ({ page }) => {
    await openView(page, "analysis");
    const roots = page.locator("#analysisView .analysis-composition-stat.root");
    await expect(roots).toBeVisible();
    const count = Number(await roots.locator("strong").textContent());

    await roots.click();
    await expectFilteredList(page, count);

    await page.getByRole("button", { name: "清除筛选" }).click();
    await expect(filterLabel(page)).toBeHidden();
    await expect(page.locator("#entryListStatus")).toBeHidden();
  });

  test("a part-of-speech bar opens the entries with that part of speech", async ({ page }) => {
    await openView(page, "analysis");
    const card = page.locator("#analysisView .analysis-card").filter({ hasText: "词性分布" });
    const row = card.locator(".analysis-bar-row[data-active-filter-id]").first();
    await expect(row).toBeVisible();
    const count = Number(await row.locator("strong").textContent());

    await row.locator(".analysis-bar-label").click();
    await expectFilteredList(page, count);
  });

  test("the subpage tabs switch the report", async ({ page }) => {
    await openView(page, "analysis");
    const tab = page.locator("#analysisView").getByRole("radio", { name: "编辑进度", exact: true });
    await tab.click();
    await expect(page.locator("#analysisView .analysis-card").filter({ hasText: "词性分布" })).toHaveCount(0);
    await page.locator("#analysisView").getByRole("radio", { name: "总览", exact: true }).click();
    await expect(page.locator("#analysisView .analysis-card").filter({ hasText: "词性分布" })).toBeVisible();
  });
});

test.describe("quality", () => {
  test("an issue's entry opens in the editor", async ({ page }) => {
    await openView(page, "quality");
    const entry = page.locator("#qualityView .analysis-issue button[data-entry-id]").first();
    await expect(entry).toBeVisible();
    const entryId = await dataAttribute(entry, "data-entry-id");
    const lemma = required(await entry.textContent()).trim();

    await entry.click();
    await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
    await expect(page.locator("#displayLemma")).toHaveText(lemma);
    await expect(page.locator(`#entryList .entry-card[data-entry-id="${entryId}"]`)).toHaveAttribute("aria-current", "true");
  });

  test("a subpage lists its issues and opens its entries as a filter", async ({ page }) => {
    await openView(page, "quality");
    const subpage = page.locator('#qualityView [data-quality-subpage]').filter({ hasText: /^IPA\s*\d+ 个词条$/ });
    await expect(subpage).toBeVisible();
    const count = Number(required(required(await subpage.textContent()).match(/(\d+) 个词条/))[1]);
    expect(count).toBeGreaterThan(0);

    await subpage.click();
    const issueEntries = page.locator("#qualityView .analysis-issue button[data-entry-id]");
    await expect(issueEntries.first()).toBeVisible();
    const ids = new Set(await issueEntries.evaluateAll((buttons) => buttons.map((button) => button.dataset.entryId)));
    expect(ids.size).toBe(count);

    await page.locator("#qualityView").getByRole("button", { name: "在词条列表查看" }).click();
    await expectFilteredList(page, count);
    const shown = await entryCards(page).evaluateAll((cards) => cards.map((card) => card.dataset.entryId));
    expect(new Set(shown)).toEqual(ids);
  });
});

// A filter opened from a report leaves the page like any other switch: the page's scroll
// position is remembered for the way back.
test("the analysis page keeps its scroll position across a filter it opened", async ({ page }) => {
  // Short enough that the overview scrolls.
  await page.setViewportSize({ width: 1280, height: 480 });
  await openView(page, "analysis");
  const card = page.locator("#analysisView .analysis-card").filter({ hasText: "词性分布" });
  const row = card.locator(".analysis-bar-row[data-active-filter-id]").last();
  await row.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(100);

  await row.locator(".analysis-bar-label").click();
  await expect(page.locator("#editorView")).toHaveClass(/\bactive\b/);
  await openView(page, "analysis");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrolled);
});
