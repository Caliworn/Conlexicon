import { required } from "../scripts/test-assertions.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { type HeldResponse, api, openView, replaceFixture } from "./support/app.ts";

const row = (page: Page, index: number) => page.locator('#corpusItemList [data-corpus-item-id="c' + index + '"]');
const list = (page: Page) => page.locator("#corpusItemList");
const response = (page: Page) => page.waitForResponse(item => item.ok() && item.request().method() === "POST"
  && /\/corpus\/items\/[^/]+\/move$/.test(new URL(item.url()).pathname));

async function setup(page: Page, app: TestServer) {
  const items = Array.from({ length: 1250 }, (_, index) => ({
    id: "c" + index, name: "item " + index, group: "large", content: "sentence " + index,
  }));
  const entries = [{
    id: "root1", lemma: "alpha",
    definitions: [{ id: "d1", meaning: "test", examples: [{ itemId: "c1245" }] }],
  }];
  await replaceFixture(page, app, {
    id: app.dictionaryId, name: "Corpus windows", entries, corpus: { items },
  });
  await expect(page.locator("#displayLemma")).toHaveText("alpha");
}

test("a saved example reveals its distant group window and returns after eviction", async ({ page, app }) => {
  await setup(page, app);
  const reads: number[] = [];
  let details = 0;
  page.on("request", item => {
    const url = new URL(item.url());
    if (item.method() === "GET" && url.pathname.endsWith("/corpus/items/c1245")) details++;
    if (item.method() === "GET" && url.pathname.endsWith("/corpus/items") && url.searchParams.get("group") === "large") {
      reads.push(Number(url.searchParams.get("offset")));
    }
  });
  const button = page.locator('[data-open-example-item="c1245"]');
  await button.click();
  const field = page.locator("#corpusContentInput");
  await expect(field).toHaveValue("sentence 1245");
  await expect(row(page, 1245)).toBeInViewport();
  await expect(row(page, 1245)).toHaveAttribute("aria-current", "true");
  expect(details).toBe(1);
  const seen = await list(page).evaluate(node => node.scrollHeight);
  for (const index of [950, 750, 550, 350, 150, 0]) {
    await list(page).evaluate((node, slot) => {
      node.scrollTop = slot / 1250 * node.scrollHeight;
    }, index);
    await expect(row(page, index)).toBeInViewport();
    await expect(field).toHaveValue("sentence 1245");
    expect(await list(page).locator(".corpus-item-card").count()).toBeLessThan(200);
  }
  expect(reads.filter(start => start === 0)).toHaveLength(2);
  expect(reads.filter(start => start === 1200)).toHaveLength(1);
  expect(await list(page).evaluate(node => node.scrollHeight)).toBe(seen);
  await openView(page, "editor");
  await button.click();
  await expect(row(page, 1245)).toBeInViewport();
  await expect(field).toHaveValue("sentence 1245");
});

test("drag and keyboard movements cross a page boundary in server order", async ({ page, app }) => {
  await setup(page, app);
  await openView(page, "corpus");
  await expect(row(page, 0)).toBeVisible();
  await list(page).evaluate(node => { node.scrollTop = 94 / 1250 * node.scrollHeight; });
  const moving = row(page, 99);
  const target = row(page, 101);
  await expect(target).toBeInViewport();
  const read = async () => (await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/items?group=large&offset=98&limit=5`)).items.map(item => item.id);
  let move = response(page);
  await moving.dragTo(target, { targetPosition: { x: 30, y: 34 } });
  await move;
  await expect(list(page).locator(".list-drop-marker")).toHaveCount(0);
  expect(await read()).toEqual(["c98", "c100", "c101", "c99", "c102"]);
  move = response(page);
  await moving.press("Alt+ArrowUp");
  await move;
  await expect(moving).toBeFocused();
  move = response(page);
  await moving.press("Alt+ArrowUp");
  await move;
  await expect(moving).toBeFocused();
  expect(await read()).toEqual(["c98", "c99", "c100", "c101", "c102"]);
});

test("a late example reveal keeps the search typed while its detail was loading", async ({ page, app }) => {
  await setup(page, app);
  let held: HeldResponse | undefined;
  await page.route(/\/corpus\/items\/c1245$/, async route => {
    held = { route, response: await route.fetch() };
  }, { times: 1 });
  await page.locator('[data-open-example-item="c1245"]').click();
  await expect.poll(() => Boolean(held)).toBe(true);
  const pending = required(held);
  const search = page.locator("#corpusSearchInput");
  await search.fill("sentence 432");
  await expect(row(page, 432)).toBeInViewport();
  await pending.route.fulfill({ response: pending.response });
  await expect(page.locator("#corpusContentInput")).toHaveValue("sentence 1245");
  await page.waitForLoadState("networkidle");
  await expect(search).toHaveValue("sentence 432");
  await expect(row(page, 432)).toBeInViewport();
  await expect(row(page, 1245)).toHaveCount(0);
});

test("corpus jumps load the landing, then read ahead only in the scrolling direction", async ({ page, app }) => {
  await setup(page, app);
  const reads: number[] = [];
  page.on("request", item => {
    const url = new URL(item.url());
    if (item.method() === "GET" && url.pathname.endsWith("/corpus/items") && url.searchParams.get("group") === "large") {
      reads.push(Number(url.searchParams.get("offset")));
    }
  });
  await openView(page, "corpus");
  await expect(row(page, 0)).toBeInViewport();
  await expect.poll(() => reads).toEqual([0, 100]);
  await page.waitForLoadState("networkidle");
  // The range includes overscan on both sides. Land far enough inside
  // a page that neither of its neighbours is needed for display.
  const jump = async (index: number) => {
    await list(page).evaluate((node, slot) => {
      node.scrollTop = slot / 1250 * node.scrollHeight - node.clientHeight / 2;
    }, index);
    await expect(row(page, index)).toBeInViewport();
  };
  await jump(650);
  await page.waitForLoadState("networkidle");
  expect(reads).toEqual([0, 100, 600]);
  await jump(657);
  await expect.poll(() => reads).toEqual([0, 100, 600, 700]);
  await jump(648);
  await expect.poll(() => reads).toEqual([0, 100, 600, 700, 500]);
  await page.waitForLoadState("networkidle");
  expect(reads).toHaveLength(5);
});
