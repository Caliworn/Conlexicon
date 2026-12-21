// The entry and corpus lists render a window of rows, not the whole dictionary (AGENTS.md,
// "性能"): the number of rows in the DOM stays bounded, at the top and after scrolling to the end.
const { test, expect } = require("./support/fixtures");
const { api, loadedCorpusCards, openView } = require("./support/app");

const ENTRY_COUNT = 3000;
const MAX_RENDERED_ROWS = 200;

test.use({ entryCount: ENTRY_COUNT });

async function scrollToEnd(list) {
  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
}

test("the entry list renders a bounded window", async ({ page, app }) => {
  const cards = page.locator("#entryList .entry-card");
  const initial = await cards.count();
  expect(initial).toBeGreaterThan(0);
  expect(initial).toBeLessThanOrEqual(MAX_RENDERED_ROWS);

  const last = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/entries?sort=lemmaDesc&limit=1`);
  const lastId = last.items[0].id;
  // Scroll repeatedly: each scroll may load the next query window.
  await expect(async () => {
    await scrollToEnd(page.locator("#entryList"));
    await expect(page.locator(`#entryList .entry-card[data-entry-id="${lastId}"]`)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15000 });
  expect(await cards.count()).toBeLessThanOrEqual(MAX_RENDERED_ROWS);
});

test("the corpus list renders a bounded window", async ({ page, app }) => {
  const groups = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/groups`);
  const total = groups.groups.reduce((sum, group) => sum + group.count, 0);
  expect(total).toBeGreaterThan(MAX_RENDERED_ROWS);

  await openView(page, "corpus");
  // Count every mounted row for the budget, but scroll a real item out.
  const cards = page.locator("#corpusItemList .corpus-item-card");
  const first = loadedCorpusCards(page).first();
  await expect(first).toBeVisible();
  expect(await cards.count()).toBeLessThanOrEqual(MAX_RENDERED_ROWS);

  const list = page.locator("#corpusItemList");
  const firstId = await first.getAttribute("data-corpus-item-id");
  await expect(async () => {
    await scrollToEnd(list);
    expect(await list.evaluate((node) => node.scrollTop + node.clientHeight >= node.scrollHeight - 2)).toBe(true);
    await expect(page.locator(`#corpusItemList [data-corpus-item-id="${firstId}"]`)).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15000 });
  expect(await cards.count()).toBeLessThanOrEqual(MAX_RENDERED_ROWS);
});
