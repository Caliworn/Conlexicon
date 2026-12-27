// The entry and corpus lists render a window of rows, not the whole dictionary (AGENTS.md,
// "性能"): the number of rows in the DOM stays bounded, at the top and after scrolling to the end.
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, holdRequests, loadedCorpusCards, openView } from "./support/app.ts";

const ENTRY_COUNT = 3000;
const MAX_RENDERED_ROWS = 200;

test.use({ entryCount: ENTRY_COUNT });

async function scrollToEnd(list: Locator) {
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
  const firstId = await dataAttribute(first, "data-corpus-item-id");
  await expect(async () => {
    await scrollToEnd(list);
    expect(await list.evaluate((node) => node.scrollTop + node.clientHeight >= node.scrollHeight - 2)).toBe(true);
    await expect(page.locator(`#corpusItemList [data-corpus-item-id="${firstId}"]`)).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15000 });
  expect(await cards.count()).toBeLessThanOrEqual(MAX_RENDERED_ROWS);
});

// A window of the query that has scrolled far away gives its rows back and is one placeholder
// until it is loaded again. Neither step moves the rows on screen.
async function listGeometry(page: Page) {
  return page.locator("#entryList").evaluate(async (list) => {
    const box = list.getBoundingClientRect();
    const read = () => {
      const shown = [...list.querySelectorAll<HTMLElement>(".query-window-placeholder, [data-entry-id]")]
        .map((node) => ({ node, rect: node.getBoundingClientRect() }))
        .filter(({ rect }) => rect.bottom > box.top + 1 && rect.top < box.bottom);
      const top = shown.sort((left, right) => left.rect.top - right.rect.top)[0];
      return {
        loading: !top || shown.some(({ node }) => node.matches(".query-window-placeholder")),
        height: list.scrollHeight,
        id: top?.node.dataset.entryId,
        offset: top ? Math.round(top.rect.top - box.top) : 0,
      };
    };
    let previous = "";
    let state = read();
    for (let same = 0; same < 4;) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      state = read();
      const next = JSON.stringify(state);
      same = !state.loading && next === previous ? same + 1 : 0;
      previous = next;
    }
    return state;
  });
}

const scrollTo = (page: Page, top: number) => page.locator("#entryList").evaluate((node, value) => { node.scrollTop = value; }, top);

for (const rootMode of [false, true]) {
  test(`a window evicted from the ${rootMode ? "root" : "entry"} list comes back in the same place`, async ({ page }) => {
    // The comfortable card is well below its estimate, so heights that got lost would show.
    await page.setViewportSize({ width: 1280, height: 1000 });
    const pages: (string | null)[] = [];
    page.on("request", (request) => {
      const { searchParams } = new URL(request.url());
      if (searchParams.has("windowOffset")) pages.push(searchParams.get("windowOffset"));
    });
    if (rootMode) {
      await page.locator("#rootModeToggleButton").click();
      await expect(page.locator("#entryList .root-entry-group").first()).toBeVisible();
      await page.locator("#expandAllRootsButton").click();
    }
    const { height } = await listGeometry(page);
    const top = Math.round(height * 0.25);
    await scrollTo(page, top);
    await listGeometry(page);
    for (let step = 1; step <= 6; step += 1) {
      await scrollTo(page, top + (step * 700));
      await listGeometry(page);
    }
    await scrollTo(page, top);
    const before = await listGeometry(page);

    // Everything measured from here on is below, and more windows than stay loaded.
    for (const share of [0.45, 0.55, 0.65, 0.75, 0.85, 0.95]) {
      await scrollTo(page, Math.round(height * share));
      await listGeometry(page);
    }
    const far = await page.locator("#entryList").evaluate((node) => node.scrollHeight);
    await scrollTo(page, top);
    const after = await listGeometry(page);
    expect(pages.length, "the window was read again").toBeGreaterThan(new Set(pages).size);
    expect(after.id).toBe(before.id);
    expect(Math.abs(after.offset - before.offset)).toBeLessThanOrEqual(2);
    expect(Math.abs(after.height - far)).toBeLessThanOrEqual(2);
  });
}

test("a window that arrives while the other mode is shown keeps its own height", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const { height } = await listGeometry(page);
  const windows = await holdRequests(page, "GET", /\/entries$/);
  await scrollTo(page, Math.round(height * 0.1));
  await windows.reach(1);
  await page.locator("#rootModeToggleButton").click();
  await expect(page.locator("#entryList .root-entry-group").first()).toBeVisible();
  // Root groups are fewer to a window, so their window is about half as tall.
  await windows.pass(0);
  await listGeometry(page);
  await page.locator("#rootModeToggleButton").click();
  await expect(page.locator("#entryList .root-entry-group")).toHaveCount(0);
  const back = await listGeometry(page);
  expect(Math.abs(back.height - height)).toBeLessThan(height * 0.01);
});

for (const rootMode of [false, true]) {
  test(`saving keeps the ${rootMode ? "root" : "entry"} list where it is after the other mode was used`, async ({ page }) => {
    const groups = page.locator("#entryList .root-entry-group");
    await page.locator("#rootModeToggleButton").click();
    await expect(groups.first()).toBeVisible();
    if (!rootMode) {
      await page.locator("#rootModeToggleButton").click();
      await expect(groups).toHaveCount(0);
    }
    await listGeometry(page);
    await scrollTo(page, 3000);
    const { id } = await listGeometry(page);
    await page.locator(`#entryList [data-entry-id="${id}"]`).first().click();
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    await page.getByRole("button", { name: "编辑词条" }).click();
    const before = await listGeometry(page);
    await page.locator("#notesInput").fill("a note");
    const queried = page.waitForResponse((response) => (
      new URL(response.url()).pathname.endsWith(rootMode ? "/root-groups" : "/entries") && response.request().method() === "GET"
    ));
    await page.keyboard.press("Control+s");
    await queried;
    const after = await listGeometry(page);
    expect(after.id).toBe(before.id);
    expect(Math.abs(after.offset - before.offset)).toBeLessThanOrEqual(2);
  });
}

test("windows that are not loaded follow the density", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await listGeometry(page);
  const height = async (density: string) => {
    await page.locator("#skinToggleButton").click();
    await page.locator(`[data-density-option="${density}"]`).click();
    await expect(page.locator("body")).toHaveAttribute("data-density", density);
    await expect(page.locator("#skinPickerMenu")).toBeHidden();
    return (await listGeometry(page)).height;
  };
  const comfortable = await height("comfortable");
  const compact = await height("compact");
  // The estimates are 145px and 100px a card, and most windows have only those.
  expect(compact / comfortable).toBeCloseTo(100 / 145, 1);
});
