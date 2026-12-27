import type { ApiResponse } from "../lib/api-contract.mts";
import { required } from "../scripts/test-assertions.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { type HeldResponse, api, loadedCorpusCards, openView } from "./support/app.ts";

const query = "tanasakuli";
const path = /\/corpus\/items$/;
const searches = (url: URL) => path.test(url.pathname) && url.searchParams.get("q") === query;
const found = (page: Page) => page.waitForResponse(item => searches(new URL(item.url())));
const search = (page: Page) => page.locator("#corpusSearchInput");

async function create(page: Page, app: TestServer) {
  const { item } = await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/corpus/items`, {
    item: { name: query, group: "", content: "unchanged" },
  });
  await openView(page, "corpus");
  await loadedCorpusCards(page).first().waitFor();
  return item;
}

async function rename(page: Page) {
  const name = page.locator('#corpusEditor [data-field="name"]');
  const response = page.waitForResponse(item => item.request().method() === "PUT" &&
    /\/corpus\/items\/[^/]+$/.test(new URL(item.url()).pathname) && item.ok());
  await name.fill("akani");
  await name.press("Control+s");
  await (await response).finished();
  await expect(name).toHaveValue("akani");
  await expect(name).toBeFocused();
}

test("leaving before the search delay preserves the text and runs the query on return", async ({ page, app }) => {
  const item = await create(page, app);
  const sent: string[] = [];
  page.on("request", request => {
    if (searches(new URL(request.url()))) sent.push(request.url());
  });
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await search(page).fill(query);
  await openView(page, "docs");
  await expect(page.locator("#docsView")).toBeVisible();
  await page.clock.runFor(450);
  expect(sent).toHaveLength(0);
  await openView(page, "corpus");
  await page.clock.resume();
  await expect(search(page)).toHaveValue(query);
  await expect(loadedCorpusCards(page)).toHaveCount(1);
  await expect(loadedCorpusCards(page).first()).toHaveAttribute("data-corpus-item-id", item.id);
  expect(sent).toHaveLength(1);
});

test("saving a corpus item rechecks membership without losing its editing session", async ({ page, app }) => {
  const item = await create(page, app);
  await search(page).fill(query);
  const results = loadedCorpusCards(page);
  await expect(results).toHaveCount(1);
  await results.first().click();
  const draft = page.locator("#corpusContentInput");
  await draft.waitFor();
  const input = await draft.elementHandle();
  await rename(page);
  expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/corpus/items?q=${query}`)).items).toEqual([]);
  await expect(page.locator("#corpusItemList")).toContainText("没有匹配的语料");
  await expect(results).toHaveCount(0);
  expect(await input.evaluate(node => node.isConnected)).toBe(true);
  await search(page).fill("akani");
  await expect(results.first()).toHaveAttribute("data-corpus-item-id", item.id);
  await expect(results.first()).toHaveAttribute("aria-current", "true");
});

test("a delayed search must not restore an item that stopped matching during a save", async ({ page, app }) => {
  await create(page, app);
  await search(page).fill(query);
  const results = loadedCorpusCards(page);
  await expect(results).toHaveCount(1);
  await results.first().click();
  await page.locator("#corpusContentInput").waitFor();
  const older = query.slice(0, -1);
  let held: HeldResponse | undefined;
  await page.route(url => path.test(url.pathname) && url.searchParams.get("q") === older, async route => {
    held = { route, response: await route.fetch() };
  }, { times: 1 });
  await search(page).fill(older);
  await expect.poll(() => Boolean(held)).toBe(true);
  const pending = required(held);
  const data: ApiResponse<"GET /api/dictionaries/:id/corpus/items"> = await pending.response.json();
  expect(data.items).toHaveLength(1);
  await rename(page);
  await pending.route.fulfill({ response: pending.response });
  await expect(page.locator("#corpusItemList")).toContainText("没有匹配的语料");
  await expect(results).toHaveCount(0);
});

test.describe("recovering a failed corpus search", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 503 GET .*\/corpus\/items\b|^Error: corpus offline\b/] });
  test("a failed query leaves loading and runs again on explicit repeat", async ({ page, app }) => {
    const item = await create(page, app);
    await page.route(searches, route => route.fulfill({
      status: 503, json: { error: { message: "corpus offline" } },
    }), { times: 1 });
    const first = found(page);
    await search(page).fill(query);
    expect((await first).status()).toBe(503);
    await expect(page.locator("#corpusItemList")).toContainText("无法读取语料");
    await search(page).fill("");
    await loadedCorpusCards(page).first().waitFor();
    await search(page).fill(query);
    await expect(loadedCorpusCards(page).first()).toHaveAttribute("data-corpus-item-id", item.id);
  });
});

test.describe("recovering a failed group overview", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 503 GET .*\/corpus\/groups\b|^Error: groups offline\b/] });
  test("explicit retry restores the list once and leaves the new item unchanged", async ({ page }) => {
    let count = 0;
    await page.route(/\/corpus\/groups$/, route => {
      count++;
      if (count > 1) return route.continue();
      return route.fulfill({ status: 503, json: { error: { message: "groups offline" } } });
    });
    await openView(page, "corpus");
    const retry = page.getByRole("button", { name: "重试读取语料" });
    await expect(retry).toBeInViewport();
    await expect(page.locator("#corpusItemList")).toContainText("无法读取语料");
    await page.locator("#newCorpusItemButton").click();
    const draft = page.locator("#corpusContentInput");
    await draft.fill("draft before retry");
    await draft.press("End");
    await page.keyboard.insertText(" and after");
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(loadedCorpusCards(page).first()).toBeInViewport();
    await expect(draft).toHaveValue("draft before retry and after");
    await draft.press("Control+z");
    await expect(draft).toHaveValue("draft before retry");
    expect(count).toBe(2);
  });
});

test.describe("recovering a mismatched corpus window", () => {
  test.use({ allowedConsoleErrors: [/^Error: Missing or mismatched corpus window\b/] });
  test("a successful HTTP status with a wrong offset requires explicit retry", async ({ page, app }) => {
    const item = await create(page, app);
    let count = 0;
    await page.route(searches, async route => {
      if (++count !== 1) return route.continue();
      const response = await route.fetch();
      const result: ApiResponse<"GET /api/dictionaries/:id/corpus/items"> = await response.json();
      result.pageInfo.windowOffset++;
      await route.fulfill({ json: result });
    });
    await search(page).fill(query);
    const retry = page.getByRole("button", { name: "重试读取语料" });
    await expect(retry).toBeInViewport();
    await expect(loadedCorpusCards(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1100, height: 620 });
    await expect(retry).toBeInViewport();
    expect(count).toBe(1);
    await retry.click();
    await expect(loadedCorpusCards(page)).toHaveCount(1);
    await expect(loadedCorpusCards(page).first()).toHaveAttribute("data-corpus-item-id", item.id);
    await expect(retry).toHaveCount(0);
    expect(count).toBe(2);
  });
});
