// Only events start the entry list's queries and choose its first entry. Drawing the list
// again reads the current state, and a write that ends after its page was left still brings
// the list back.
import type { ApiResponse } from "../lib/api-contract.mts";
import { required } from "../scripts/test-assertions.mts";
import type { Page, Route } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { boxOf, dataAttribute, type TextControl, api, getEntry, holdRequests, openView, replaceFixture } from "./support/app.ts";

const list = (page: Page) => page.locator("#entryList");
const cards = (page: Page) => list(page).locator("[data-entry-id]");
const activeCard = (page: Page) => list(page).locator(".active[data-entry-id]");
const frame = (page: Page) => page.evaluate(() => new Promise(requestAnimationFrame));

// Every read the entry page can start on its own. Only the first window of a query has no offset.
function countReads(page: Page, pattern = /\/(entries|root-groups|tag-registry|filter-facts)(\/.*)?$/) {
  const reads: string[] = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (!pathname.startsWith("/api/dictionaries/") || !pattern.test(pathname)) return;
    reads.push(`${request.method()} ${pathname}${searchParams.has("windowOffset") ? " window" : ""}`);
  });
  return reads;
}

async function toggleRootMode(page: Page) {
  const arrived = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/root-groups"));
  await page.locator("#rootModeToggleButton").click();
  await arrived;
  await expect(list(page).locator(".root-entry-group").first()).toBeVisible();
}

// Language, density, layout and theme each draw the list or its cards again.
async function redraw(page: Page) {
  for (const lang of ["en", "zh-CN"]) {
    await page.locator("#languageToggleButton").click();
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator("#languageToggleButton")).toBeEnabled();
  }
  for (const density of ["comfortable", "compact"]) {
    await page.locator("#skinToggleButton").click();
    await page.locator(`[data-density-option="${density}"]`).click();
    await expect(page.locator("body")).toHaveAttribute("data-density", density);
    await expect(page.locator("#skinPickerMenu")).toBeHidden();
    await expect(page.locator("#skinToggleButton")).toBeEnabled();
  }
  await page.setViewportSize({ width: 700, height: 610 });
  await frame(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await frame(page);
}

for (const rootMode of [false, true]) {
  test(`drawing the ${rootMode ? "root" : "entry"} list again starts no reads and keeps the selection`, async ({ page }) => {
    if (rootMode) await toggleRootMode(page);
    await cards(page).nth(3).click();
    const id = await dataAttribute(activeCard(page), "data-entry-id");
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    await page.waitForLoadState("networkidle");
    const reads = countReads(page);
    await redraw(page);
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
    expect(reads).toEqual([]);
  });

  test.describe(`a failed ${rootMode ? "root" : "entry"} query`, () => {
    test.use({ allowedConsoleErrors: [/^HTTP 500 GET |Test failure/] });

    test("is not repeated by drawing, only by a change of the query", async ({ page }) => {
      const path = rootMode ? /\/root-groups$/ : /\/entries$/;
      let failing = true;
      await page.route((url) => path.test(url.pathname), (route) => (failing
        ? route.fulfill({ status: 500, json: { error: { code: "test_failure", message: "Test failure" } } })
        : route.continue()));
      if (rootMode) await page.locator("#rootModeToggleButton").click();
      else {
        await page.locator("#entrySortButton").click();
        await page.getByRole("menuitemradio", { name: "Z → A" }).click();
      }
      await expect(list(page)).toContainText("无法加载");
      const reads = countReads(page, path);
      await redraw(page);
      await expect(list(page)).toContainText("无法加载");
      expect(reads).toEqual([]);
      failing = false;
      await page.locator("#searchInput").fill("a");
      await expect(cards(page).first()).toBeVisible();
      expect(reads).toHaveLength(1);
    });
  });
}

test("switching to root mode and back reuses the entry query", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const reads = countReads(page, /\/(entries|root-groups)$/);
  const id = await dataAttribute(activeCard(page), "data-entry-id");
  await toggleRootMode(page);
  await page.locator("#rootModeToggleButton").click();
  await expect(list(page).locator(".root-entry-group")).toHaveCount(0);
  await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
  expect(reads).toEqual([expect.stringContaining("/root-groups")]);
});

test("a redraw during the search delay keeps the rows and leaves the query to the search", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const reads = countReads(page, /\/entries$/);
  const before = await cards(page).count();
  const [shown, failed] = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>("#searchInput")!;
    input.value = "a";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector<HTMLButtonElement>("#languageToggleButton")!.click();
    const entries = document.querySelector("#entryList")!;
    return [entries.querySelectorAll("[data-entry-id]").length, /Could not load/.test(entries.textContent)];
  });
  expect(failed).toBe(false);
  expect(shown).toBe(before);
  await expect(page.locator("#entryListStatusCount")).toContainText("result");
  await expect(page.locator("#entryListStatusCount")).not.toHaveAttribute("data-stale");
  expect(reads).toHaveLength(1);
});

const typeSearch = (page: Page, text: string) => page.locator("#searchInput").evaluate((input: TextControl, value) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}, text);

for (const rootMode of [false, true]) {
  const name = rootMode ? "root" : "entry";
  const path = rootMode ? /\/root-groups$/ : /\/entries$/;
  const count = (page: Page) => page.locator("#entryListStatusCount");

  test(`a search of the ${name} list that had to wait its turn is sent as it was typed`, async ({ page }) => {
    await page.waitForLoadState("networkidle");
    if (rootMode) await toggleRootMode(page);
    const queries = await holdRequests(page, "GET", path);
    const text = (index: number) => new URL(queries.route(index).request().url()).searchParams.get("q");
    await typeSearch(page, "a");
    await queries.reach(1);
    // Keep transport latency outside the 250 ms search delay. A slow
    // browser can otherwise start a different search between two keys.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await typeSearch(page, "an");
    await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "true");
    await page.clock.runFor(300);
    // The first answer lets the second search go while the next key's delay still runs.
    await typeSearch(page, "zzzz");
    await queries.pass(0);
    await queries.reach(2);
    expect(text(1)).toBe("an");
    const answered = page.waitForResponse((response) => new URL(response.url()).searchParams.get("q") === "an");
    await queries.pass(1);
    const { pageInfo: { total } }: ApiResponse<"GET /api/dictionaries/:id/entries"> = await (await answered).json();
    expect(total).toBeGreaterThan(0);
    await page.clock.resume();
    await queries.reach(3);
    expect(text(2)).toBe("zzzz");
    await queries.pass(2);
    await expect(count(page)).toHaveText(rootMode ? "命中 0 个词根组" : "0 条结果");

    // The answer that nobody saw is there for its own search, and only for that.
    await typeSearch(page, "an");
    await expect(count(page)).toHaveText(rootMode ? `命中 ${total} 个词根组` : `${total} 条结果`);
    await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
    expect(queries.count()).toBe(3);
  });

  test(`results of the ${name} list that arrive while the search is being changed count when it is changed back`, async ({ page }) => {
    await page.waitForLoadState("networkidle");
    if (rootMode) await toggleRootMode(page);
    const queries = await holdRequests(page, "GET", path);
    await typeSearch(page, "a");
    await queries.reach(1);
    // Keep transport latency outside the 250 ms search delay. A slow
    // browser can otherwise start a different search between two keys.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    const answered = page.waitForResponse((response) => path.test(new URL(response.url()).pathname));
    await typeSearch(page, "ab");
    await queries.pass(0);
    await (await answered).finished();
    await page.clock.runFor(32);
    await typeSearch(page, "a");
    await page.clock.runFor(300);
    await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
    await expect(count(page)).toContainText(rootMode ? /^命中 [1-9]\d* 个词根组$/ : /^[1-9]\d* 条结果$/);
    await expect(count(page)).not.toHaveAttribute("data-stale");
    await page.clock.runFor(300);
    await page.clock.resume();
    expect(queries.count()).toBe(1);
  });
}

test.describe("an entry that is gone", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 404 GET |gone/] });

  test("leaves nothing selected until the user acts, whatever is drawn", async ({ page }) => {
    const card = activeCard(page);
    const id = await dataAttribute(card, "data-entry-id");
    await page.route((url) => url.pathname.endsWith(`/entries/${id}`), (route) => route.fulfill({
      status: 404, json: { error: { code: "entry_not_found", message: "gone" } },
    }));
    await page.reload();
    await expect(page.locator("#displayLemma")).toHaveText("无法加载词条详情");
    await card.click();
    await expect(card).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    const reads = countReads(page);
    await redraw(page);
    await expect(card).toHaveCount(0);
    expect(reads).toEqual([]);

    // Coming back to the page is an action: the plain list offers its first entry again.
    await openView(page, "tags");
    await openView(page, "editor");
    await expect(card).toHaveAttribute("data-entry-id", id);
  });
});

test.describe("a write that ends after returning to the entry page", () => {
  test.use({ entryCount: 700 });

  for (const rootMode of [false, true]) {
    test(`the ${rootMode ? "root" : "entry"} list queries the new version and loads to its end`, async ({ page }) => {
      const path = rootMode ? /\/root-groups$/ : /\/entries$/;
      if (rootMode) await toggleRootMode(page);
      const moves = await holdRequests(page, "POST", /\/corpus\/items\/[^/]+\/move$/);
      await openView(page, "corpus");
      const item = page.locator("#corpusItemList .corpus-item-card[data-corpus-item-id]").first();
      await item.focus();
      await page.keyboard.press("Alt+ArrowDown");
      await moves.reach(1);
      await openView(page, "editor");
      await expect(cards(page).first()).toBeVisible();

      const id = await dataAttribute(activeCard(page), "data-entry-id");
      const reads = countReads(page, path);
      await moves.pass(0);
      await expect.poll(() => reads.length).toBeGreaterThan(0);
      await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
      await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
      // Windows of a query that nobody resumed leave only placeholders at the end.
      await expect(async () => {
        await list(page).evaluate((node) => { node.scrollTop = node.scrollHeight; });
        expect(await list(page).evaluate((node) => {
          const { bottom } = node.getBoundingClientRect();
          return [...node.querySelectorAll<HTMLElement>("[data-entry-id]")].some((card) => {
            const box = card.getBoundingClientRect();
            return box.top < bottom && box.bottom > bottom - 60;
          });
        })).toBe(true);
      }).toPass({ timeout: 10000 });
      expect(reads.filter((read) => !read.endsWith("window"))).toHaveLength(1);
    });
  }

  // The write drops the detail as well. The rows on screen hide that until something draws it.
  async function moveBehindEditor(page: Page) {
    const id = await dataAttribute(activeCard(page), "data-entry-id");
    const moves = await holdRequests(page, "POST", /\/corpus\/items\/[^/]+\/move$/);
    await openView(page, "corpus");
    await page.locator("#corpusItemList .corpus-item-card[data-corpus-item-id]").first().focus();
    await page.keyboard.press("Alt+ArrowDown");
    await moves.reach(1);
    await openView(page, "editor");
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
    await expect(page.locator("#editEntryButton")).toBeVisible();
    return { id, moves, details: await holdRequests(page, "GET", /\/entries\/[^/]+$/) };
  }

  async function switchLanguage(page: Page, lang: string) {
    await page.locator("#languageToggleButton").click();
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
  }

  test("the open entry is read again and can be drawn again", async ({ page, app }) => {
    const { id, moves, details } = await moveBehindEditor(page);
    const { lemma } = await getEntry(app, id);
    await moves.pass(0);
    await details.reach(1);
    await details.pass(0);
    await switchLanguage(page, "en");
    await expect(page.locator("#displayLemma")).toHaveText(lemma);
    await expect(page.locator("#editEntryButton")).toBeVisible();
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    expect(details.count()).toBe(1);
  });

  for (const full of [false, true]) {
    test(`a ${full ? "full" : "partial"} edit keeps its draft, and the entry is read when it ends`, async ({ page, app }) => {
      const { id, moves, details } = await moveBehindEditor(page);
      const { lemma } = await getEntry(app, id);
      let field = page.locator("#notesInput");
      let cancel = page.locator("#entryForm").getByRole("button", { name: /^(取消|Cancel)$/ });
      if (full) {
        await page.getByRole("button", { name: "编辑词条" }).click();
      } else {
        const section = page.locator('#entryDisplay [data-edit-section="definitions"]');
        await section.click({ button: "right" });
        field = section.locator("textarea, input[type=text]").first();
        cancel = section.getByRole("button", { name: /^(取消|Cancel)$/ });
      }
      await field.fill("an unsaved draft");
      const listed = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/entries"));
      await moves.pass(0);
      await listed;
      await switchLanguage(page, "en");
      await expect(field).toHaveValue("an unsaved draft");
      expect(details.count()).toBe(0);

      await cancel.click();
      await details.reach(1);
      await details.pass(0);
      await switchLanguage(page, "zh-CN");
      await expect(page.locator("#displayLemma")).toHaveText(lemma);
      await expect(page.locator("#editEntryButton")).toBeVisible();
      await expect(field).toBeHidden();
    });
  }
});

async function scrollThrough(page: Page, shares: number[]) {
  for (const share of shares) {
    await list(page).evaluate((node, value) => { node.scrollTop = node.scrollHeight * value; }, share);
    await frame(page);
    await frame(page);
    await page.waitForLoadState("networkidle");
    await expect(list(page).locator(".query-window-placeholder")).toHaveCount(0);
  }
}

async function sortDescending(page: Page) {
  const sorted = page.waitForResponse((response) => new URL(response.url()).searchParams.get("sort") === "lemmaDesc");
  await page.locator("#entrySortButton").click();
  await page.getByRole("menuitemradio", { name: "Z → A" }).click();
  await sorted;
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
}

// Clicks the first card that is wholly in view and returns its entry.
function chooseVisibleCard(page: Page) {
  return list(page).evaluate((node) => {
    const box = node.getBoundingClientRect();
    const card = [...node.querySelectorAll<HTMLElement>("[data-entry-id]")].find((item) => item.getBoundingClientRect().top > box.top + 60)!;
    card.click();
    return card.dataset.entryId!;
  });
}

test.describe("an entry that is still being located", () => {
  test.use({ entryCount: 2000 });

  for (const rootMode of [false, true]) {
    test(`does not move the ${rootMode ? "root" : "entry"} list while the detail of another one loads`, async ({ page }) => {
      await sortDescending(page);
      if (rootMode) await toggleRootMode(page);
      await scrollThrough(page, [0.02]);
      const locations = await holdRequests(page, "GET", /\/location$/);
      const details = await holdRequests(page, "GET", /\/entries\/[^/]+$/);
      await page.locator("#focusEntryListButton").click();
      await locations.reach(1);
      const top = await list(page).evaluate((node) => node.scrollTop);
      const chosen = await chooseVisibleCard(page);
      await details.reach(1);
      const reads = countReads(page, /\/(entries|root-groups)$/);
      const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/location"));
      await locations.pass(0);
      await answered;
      for (let count = 0; count < 5; count += 1) await frame(page);
      expect(await list(page).evaluate((node) => node.scrollTop)).toBe(top);
      await details.pass(0);
      await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
      await frame(page);
      await frame(page);
      await expect(activeCard(page).first()).toHaveAttribute("data-entry-id", chosen);
      expect(await list(page).evaluate((node) => node.scrollTop)).toBe(top);
      expect(reads).toEqual([]);
      expect(locations.count()).toBe(1);
    });
  }

  for (const rootMode of [false, true]) test(`does not take the ${rootMode ? "root" : "entry"} rows away once another one on screen is chosen`, async ({ page }) => {
    await sortDescending(page);
    if (rootMode) await toggleRootMode(page);
    await scrollThrough(page, [0.05, 0.15, 0.25, 0.35, 0.02]);
    const locations = await holdRequests(page, "GET", /\/location$/);
    await page.locator("#focusEntryListButton").click();
    await locations.reach(1);
    const chosen = await chooseVisibleCard(page);
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", chosen);
    await page.waitForLoadState("networkidle");
    const reads = countReads(page, /\/(entries|root-groups)$/);
    const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/location"));
    await locations.pass(0);
    await answered;
    await frame(page);
    await frame(page);
    await expect(activeCard(page)).toBeInViewport();
    await expect(list(page).locator(".query-window-placeholder")).toHaveCount(0);
    expect(reads).toEqual([]);
  });
});

test.describe("an entry located after another tab added one", () => {
  test.use({ entryCount: 600 });

  for (const rootMode of [false, true]) test(`is found in the new results of the ${rootMode ? "root" : "entry"} list`, async ({ page, app }) => {
    const id = await dataAttribute(activeCard(page), "data-entry-id");
    await sortDescending(page);
    if (rootMode) {
      await toggleRootMode(page);
      await page.waitForLoadState("networkidle");
    }
    await expect(activeCard(page)).toHaveCount(0);
    await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
      entry: { lemma: "ʒʒʒ", pronunciation: "", tags: [], definitions: [] },
    });
    const reads = countReads(page, rootMode ? /\/root-groups$/ : /\/entries$/);
    await page.locator("#focusEntryListButton").click();
    await expect(activeCard(page)).toBeInViewport();
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
    expect(reads.filter((read) => !read.endsWith("window"))).toHaveLength(1);
    await scrollThrough(page, [0]);
    await expect(cards(page).first()).toContainText("ʒʒʒ");
  });
});

test.describe("the entries of a root group", () => {
  const entriesPath = /\/root-groups\/[^/]+\/entries$/;
  const derivedRows = (page: Page) => list(page).locator(".derived-entry-row");
  const toggle = (page: Page) => list(page).locator(".root-toggle-button").first();
  const toggleById = (page: Page, rootId: string) => list(page).locator(`.root-entry-group[data-root-id="${rootId}"] .root-toggle-button`);

  // Opens the first group that has any, and returns its root.
  async function openGroup(page: Page) {
    const rootId = await dataAttribute(list(page).locator(".root-entry-group", { has: page.locator(".root-toggle-button") }).first(), "data-root-id");
    await toggle(page).click();
    await expect(toggleById(page, rootId)).toHaveAttribute("aria-expanded", "true");
    return rootId;
  }

  test("stay away when they arrive after the group was closed", async ({ page }) => {
    await toggleRootMode(page);
    const entries = await holdRequests(page, "GET", entriesPath);
    const rootId = await openGroup(page);
    await entries.reach(1);
    await toggleById(page, rootId).click();
    const answered = page.waitForResponse((response) => entriesPath.test(new URL(response.url()).pathname));
    await entries.pass(0);
    await answered;
    await frame(page);
    await frame(page);
    await expect(derivedRows(page)).toHaveCount(0);
    await expect(toggleById(page, rootId)).toHaveAttribute("aria-expanded", "false");
    // Opened again they are there at once.
    await toggleById(page, rootId).click();
    await expect(derivedRows(page).first()).toBeVisible();
    expect(entries.count()).toBe(1);
  });

  test("belong to the query the group was opened in", async ({ page }) => {
    await toggleRootMode(page);
    const entries = await holdRequests(page, "GET", entriesPath);
    const rootId = await openGroup(page);
    await entries.reach(1);
    await page.locator("#entrySortButton").click();
    await page.getByRole("menuitemradio", { name: "Z → A" }).click();
    await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
    await entries.pass(0);
    await frame(page);
    await list(page).evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await expect(toggleById(page, rootId)).toHaveAttribute("aria-expanded", "true");
    await entries.reach(2);
    const sort = (index: number) => new URL(entries.route(index).request().url()).searchParams.get("sort");
    expect([sort(0), sort(1)]).toEqual(["lemmaAsc", "lemmaDesc"]);
    await entries.pass(1);
    await expect(derivedRows(page).first()).toBeVisible();
  });

  test("are shown when they arrive while the search is being changed and it is changed back", async ({ page }) => {
    await toggleRootMode(page);
    const entries = await holdRequests(page, "GET", entriesPath);
    await openGroup(page);
    await entries.reach(1);
    const answered = page.waitForResponse((response) => entriesPath.test(new URL(response.url()).pathname));
    // Within one search delay, which a slow test machine could otherwise outlast.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await typeSearch(page, "x");
    await entries.pass(0);
    await answered;
    await page.waitForTimeout(100);
    await typeSearch(page, "");
    await page.clock.resume();
    await expect(derivedRows(page).first()).toBeVisible();
    expect(entries.count()).toBe(1);
  });

  test("are read again after a write, in the group that stayed open", async ({ page, app }) => {
    await toggleRootMode(page);
    await openGroup(page);
    await derivedRows(page).first().click();
    const id = await dataAttribute(derivedRows(page).first(), "data-entry-id");
    await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
    await page.getByRole("button", { name: "编辑词条" }).click();
    await page.locator("#lemmaInput").fill("derivedrenamed");
    const read = page.waitForResponse((response) => entriesPath.test(new URL(response.url()).pathname));
    await page.keyboard.press("Control+s");
    await read;
    await expect(derivedRows(page).filter({ hasText: "derivedrenamed" })).toBeInViewport();
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
    expect((await getEntry(app, id)).lemma).toBe("derivedrenamed");
  });

  test("leave the plain list alone when they arrive in it, and are there on return", async ({ page }) => {
    await toggleRootMode(page);
    const entries = await holdRequests(page, "GET", entriesPath);
    await openGroup(page);
    await entries.reach(1);
    await page.locator("#rootModeToggleButton").click();
    await expect(list(page).locator(".root-entry-group")).toHaveCount(0);
    const answered = page.waitForResponse((response) => entriesPath.test(new URL(response.url()).pathname));
    await entries.pass(0);
    await answered;
    await frame(page);
    await frame(page);
    await expect(derivedRows(page)).toHaveCount(0);
    await expect(cards(page).first()).toBeVisible();
    await page.locator("#rootModeToggleButton").click();
    await expect(derivedRows(page).first()).toBeVisible();
    expect(entries.count()).toBe(1);
  });

  test.describe("that cannot be read", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 500 GET |Test failure/] });

    test("are asked for again by opening the group, not by drawing it", async ({ page }) => {
      await toggleRootMode(page);
      const entries = await holdRequests(page, "GET", entriesPath);
      const rootId = await openGroup(page);
      await entries.reach(1);
      await entries.fail(0);
      await expect(list(page)).toContainText("无法加载衍生词条");
      await redraw(page);
      await expect(list(page)).toContainText("无法加载衍生词条");
      expect(entries.count()).toBe(1);
      await toggleById(page, rootId).click();
      await toggleById(page, rootId).click();
      await entries.reach(2);
      await entries.pass(1);
      await expect(derivedRows(page).first()).toBeVisible();
    });
  });
});

test.describe("a derived entry far down the root list", () => {
  test.use({ entryCount: 2000 });

  // A derived entry with several roots, which come in the order of the root list.
  async function derivedEntry(app: TestServer) {
    const base = `/api/dictionaries/${app.dictionaryId}` as const;
    const { entries } = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
    const linked = ({ etymology }: typeof entries[number]) => etymology.sources.filter(({ entryId }) => entryId);
    const rootIds = new Set(entries.filter((entry) => !linked(entry).length).map((entry) => entry.id));
    const entry = required(entries.find((item) => linked(item).length > 1 && linked(item).every(({ entryId }) => rootIds.has(entryId))));
    const roots = await Promise.all(linked(entry).map(async ({ entryId }) => {
      const { location } = await api(app, "GET", `${base}/root-groups/location?entryId=${entry.id}&preferredRootId=${entryId}`);
      if (!location.found) throw new Error("Missing root for " + entryId);
      return location;
    }));
    return { id: entry.id, lemma: entry.lemma, roots: roots.sort((left, right) => left.groupIndex - right.groupIndex) };
  }

  test("is found in the group nearest to the view, which opens", async ({ page, app }) => {
    const { id, lemma, roots } = await derivedEntry(app);
    expect(roots.length).toBeGreaterThan(1);
    // A hit shows its group open; the entry stays selected when the search is cleared.
    await toggleRootMode(page);
    await typeSearch(page, lemma);
    await list(page).locator(`.derived-entry-row[data-entry-id="${id}"]`).first().click();
    await expect(page.locator("#displayLemma")).toHaveText(lemma);
    for (const [share, nearest] of [[0, roots[0]], [1, required(roots.at(-1))]] as const) {
      // From the plain list the root list starts over, with every group closed.
      await page.locator("#rootModeToggleButton").click();
      await typeSearch(page, "");
      await expect(page.locator("#entryListStatus")).toBeHidden();
      await page.locator("#rootModeToggleButton").click();
      await expect(list(page).locator(".root-entry-group").first()).toBeVisible();
      await page.locator("#collapseAllRootsButton").evaluate((button: HTMLElement) => button.click());
      await scrollThrough(page, [share]);
      await page.locator("#focusEntryListButton").click();
      const row = list(page).locator(`[data-root-id="${nearest.rootId}"] .derived-entry-row[data-entry-id="${id}"]`);
      await expect(row).toBeInViewport();
      await expect(list(page).locator(`.root-entry-group[data-root-id="${nearest.rootId}"]`)).toHaveClass(/expanded/);
      await expect(list(page).locator(`.derived-entry-row[data-entry-id="${id}"]`)).toHaveCount(1);
    }
  });
});

test.describe("a list with a segment for each letter", () => {
  // 300 roots under each letter from b to e, and the entries derived from some of them.
  // A segment is long enough that the next one is not loaded beside it.
  async function importLetters(page: Page, app: TestServer, derived: { lemma: string; from: string[] }[] = []) {
    const roots = [..."bcde"].flatMap((letter) => (
      Array.from({ length: 300 }, (_, index) => `${letter}${String(index).padStart(3, "0")}`)));
    await replaceFixture(page, app, {
      id: app.dictionaryId,
      name: "Letters",
      entries: [
        ...roots.map((lemma) => ({ id: `r-${lemma}`, lemma })),
        ...derived.map(({ lemma, from }) => ({
          id: `x-${lemma}`, lemma, etymology: { sources: from.map((text) => ({ entryId: `r-${text}`, text })) },
        })),
      ],
    });
  }

  async function jumpTo(page: Page, letter: string) {
    await page.locator(".list-navigator").hover();
    // The rail takes the press, the label only shows where.
    const label = page.locator(".list-navigator-label", { hasText: new RegExp(`^${letter}$`, "i") });
    await expect(label).toBeVisible();
    const box = await boxOf(label);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }

  // Once the list has come to rest, the card is in the upper half of the view. A jump can stop
  // a few short cards early (A74), while a wrong segment position is hundreds of cards off.
  async function expectNearTop(page: Page, lemma: string) {
    await page.waitForLoadState("networkidle");
    for (let count = 0; count < 10; count += 1) await frame(page);
    await expect.poll(() => list(page).evaluate((node, id) => {
      const { top, height } = node.getBoundingClientRect();
      const shown = [...node.querySelectorAll<HTMLElement>("[data-entry-id]")]
        .map((card) => [card.dataset.entryId, (card.getBoundingClientRect().top - top) / height] as const)
        .filter(([, place]) => place >= 0 && place <= 0.5);
      return shown.some(([entryId]) => entryId === id) ? id : shown.map(([entryId]) => entryId).join(" ");
    }, `r-${lemma}`)).toBe(`r-${lemma}`);
  }

  // The first window is loaded before the entry is located, the fourth is not.
  for (const [parent, next] of [["b010", "c"], ["c010", "d"]]) {
    test(`places them after the group that locating an entry opened in ${parent}`, async ({ page, app }) => {
      await importLetters(page, app, Array.from({ length: 520 }, (_, index) => (
        { lemma: `x${String(index).padStart(3, "0")}`, from: [parent] })));
      await typeSearch(page, "x300");
      await list(page).locator('[data-entry-id="x-x300"]').click();
      await expect(page.locator("#displayLemma")).toHaveText("x300");
      await typeSearch(page, "");
      await expect(page.locator("#entryListStatus")).toBeHidden();
      await toggleRootMode(page);
      await page.waitForLoadState("networkidle");
      await page.locator("#focusEntryListButton").click();
      await expect(list(page).locator('.derived-entry-row[data-entry-id="x-x300"]')).toBeInViewport();
      await jumpTo(page, next);
      await expectNearTop(page, `${next}000`);
    });
  }

  // The answer comes when the list has another mode, and the user has gone on from there.
  for (const change of ["from root mode", "to root mode"]) {
    test(`forgets an entry that was being located when the mode changes ${change}`, async ({ page, app }) => {
      await importLetters(page, app);
      await list(page).locator('[data-entry-id="r-b000"]').click();
      await expect(page.locator("#displayLemma")).toHaveText("b000");
      await sortDescending(page);
      if (change !== "to root mode") await toggleRootMode(page);
      await page.waitForLoadState("networkidle");
      const locations = await holdRequests(page, "GET", change === "to root mode" ? /(?<!root-groups)\/location$/ : /\/root-groups\/location$/);
      const reads = countReads(page, /\/location$/);
      await page.locator("#focusEntryListButton").click();
      await locations.reach(1);
      await page.locator("#rootModeToggleButton").click();
      await expect(list(page).locator(".root-entry-group").first()).toBeVisible({ visible: change === "to root mode" });
      const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/location"));
      await locations.pass(0);
      await answered;
      await expectNearTop(page, "e299");
      await jumpTo(page, "c");
      await expectNearTop(page, "c299");
      expect(reads).toHaveLength(1);
    });
  }

  test.describe("when another client adds an entry and the query expires", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 409 GET /] });

    const entriesPath = /\/dictionaries\/[^/]+\/entries$/;
    const groupsPath = /\/root-groups$/;
    const toggle = (page: Page, lemma: string) => list(page).locator(`.root-entry-group[data-root-id="r-${lemma}"] .root-toggle-button`);
    const scrollTop = (page: Page) => list(page).evaluate((node) => node.scrollTop);
    const addFirst = (app: TestServer) => api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
      entry: { lemma: "a000", pronunciation: "", tags: [], definitions: [] },
    });

    async function setOpen(page: Page, lemma: string, open: boolean) {
      await toggle(page, lemma).click();
      await expect(toggle(page, lemma)).toHaveAttribute("aria-expanded", String(open));
    }

    async function settle(page: Page) {
      await page.waitForLoadState("networkidle");
      for (let count = 0; count < 5; count += 1) await frame(page);
    }

    // Scrolls to where nothing is loaded, and returns the reads for it, held. Later ones pass.
    async function holdNextWindows(page: Page, path: RegExp, share: number) {
      const held: Route[] = [];
      let holding = true;
      await page.route((url) => path.test(url.pathname), (route) => {
        if (holding) held.push(route);
        else return route.fallback();
      });
      await list(page).evaluate((node, value) => { node.scrollTop = node.scrollHeight * value; }, share);
      await expect.poll(() => held.length).toBeGreaterThan(0);
      await frame(page);
      holding = false;
      return held;
    }

    // The server only answers now, after the write.
    async function expire(page: Page, windows: Route[], path: RegExp) {
      const expired = page.waitForResponse((response) => path.test(new URL(response.url()).pathname));
      for (const route of windows) await route.continue();
      expect((await expired).status()).toBe(409);
    }

    test("the entry list leaves root mode as the user has it, and is read again on return", async ({ page, app }) => {
      await importLetters(page, app, [{ lemma: "x0", from: ["b013"] }, { lemma: "x1", from: ["b015"] }]);
      await list(page).locator('[data-entry-id="r-b000"]').click();
      await expect(page.locator("#displayLemma")).toHaveText("b000");
      await page.waitForLoadState("networkidle");
      const windows = await holdNextWindows(page, entriesPath, 0.25);
      await addFirst(app);
      await toggleRootMode(page);
      await list(page).evaluate((node) => { node.scrollTop = 700; });
      await setOpen(page, "b013", true);
      await setOpen(page, "b013", false);
      await settle(page);
      const place = await scrollTop(page);
      const reads = countReads(page, /\/(root-groups|location)$/);
      await expire(page, windows, entriesPath);
      await settle(page);
      await expect(toggle(page, "b013")).toHaveAttribute("aria-expanded", "false");
      expect(await scrollTop(page)).toBe(place);
      await setOpen(page, "b015", true);
      await settle(page);
      await expect(toggle(page, "b013")).toHaveAttribute("aria-expanded", "false");
      expect(reads).toEqual([]);
      await page.locator("#rootModeToggleButton").click();
      await scrollThrough(page, [0]);
      await expect(cards(page).first()).toContainText("a000");
    });

    test("the root list leaves the entry list where the user has it, and is read again on return", async ({ page, app }) => {
      await importLetters(page, app);
      await list(page).locator('[data-entry-id="r-b000"]').click();
      await expect(page.locator("#displayLemma")).toHaveText("b000");
      await toggleRootMode(page);
      await page.waitForLoadState("networkidle");
      const windows = await holdNextWindows(page, groupsPath, 0.5);
      await addFirst(app);
      await page.locator("#rootModeToggleButton").click();
      await expect(list(page).locator(".root-entry-group")).toHaveCount(0);
      await list(page).evaluate((node) => { node.scrollTop = 700; });
      await settle(page);
      const place = await scrollTop(page);
      const reads = countReads(page, /\/(entries|location)$/);
      await expire(page, windows, groupsPath);
      await settle(page);
      expect(await scrollTop(page)).toBe(place);
      expect(reads).toEqual([]);
      await toggleRootMode(page);
      await scrollThrough(page, [0]);
      await expect(cards(page).first()).toContainText("a000");
    });

    test("the root list returns to the selected entry, not into the group toggled last", async ({ page, app }) => {
      await importLetters(page, app, [{ lemma: "x0", from: ["b003"] }, { lemma: "x1", from: ["b005"] }]);
      await list(page).locator('[data-entry-id="r-b000"]').click();
      await expect(page.locator("#displayLemma")).toHaveText("b000");
      await toggleRootMode(page);
      await setOpen(page, "b003", true);
      await setOpen(page, "b003", false);
      await page.waitForLoadState("networkidle");
      const windows = await holdNextWindows(page, groupsPath, 0.5);
      await addFirst(app);
      await expire(page, windows, groupsPath);
      await expect(activeCard(page)).toBeInViewport();
      await settle(page);
      await expect(toggle(page, "b003")).toHaveAttribute("aria-expanded", "false");
      await setOpen(page, "b005", true);
      await settle(page);
      await expect(toggle(page, "b003")).toHaveAttribute("aria-expanded", "false");
    });

    test("the root list returns to the group the derived entry was chosen in", async ({ page, app }) => {
      await importLetters(page, app, [{ lemma: "x0", from: ["b010", "d010"] }, { lemma: "x1", from: ["d005"] }]);
      await toggleRootMode(page);
      await list(page).evaluate((node) => { node.scrollTop = 500; });
      await setOpen(page, "b010", true);
      const chosen = list(page).locator('.root-derived-list[data-root-id="r-b010"] [data-entry-id="x-x0"]');
      await chosen.click();
      await expect(page.locator("#displayLemma")).toHaveText("x0");
      await settle(page);
      await jumpTo(page, "d");
      await settle(page);
      await setOpen(page, "d005", true);
      await settle(page);
      const windows = await holdNextWindows(page, groupsPath, 1);
      await addFirst(app);
      await expire(page, windows, groupsPath);
      await expect(chosen).toBeInViewport();
      await settle(page);
      await jumpTo(page, "d");
      await settle(page);
      await expect(toggle(page, "d005")).toHaveAttribute("aria-expanded", "true");
      await expect(toggle(page, "d010")).toHaveAttribute("aria-expanded", "false");
    });

    test("the root list finds the selected entry in the group the other client moved it to", async ({ page, app }) => {
      await importLetters(page, app, [{ lemma: "x0", from: ["b010"] }, { lemma: "x1", from: ["b010"] }]);
      await toggleRootMode(page);
      await list(page).evaluate((node) => { node.scrollTop = 500; });
      await setOpen(page, "b010", true);
      await list(page).locator('[data-entry-id="x-x0"]').click();
      await expect(page.locator("#displayLemma")).toHaveText("x0");
      await setOpen(page, "b010", false);
      await settle(page);
      const windows = await holdNextWindows(page, groupsPath, 1);
      const entry = await getEntry(app, "x-x0");
      const update = {
        entry: { ...entry, etymology: { ...entry.etymology, sources: [{ entryId: "r-d010", text: "d010" }] } },
        baseUpdatedAt: entry.updatedAt,
      };
      await api(app, "PUT", `/api/dictionaries/${app.dictionaryId}/entries/x-x0`, update);
      await expire(page, windows, groupsPath);
      await expect(list(page).locator('.root-derived-list[data-root-id="r-d010"] [data-entry-id="x-x0"]')).toBeInViewport();
      await list(page).evaluate((node) => { node.scrollTop = 500; });
      await expect(toggle(page, "b010")).toHaveAttribute("aria-expanded", "false");
    });
  });
});

test("the root list is read again when an import replaces the dictionary under the same version", async ({ page, app }) => {
  await toggleRootMode(page);
  await page.waitForLoadState("networkidle");
  const replacement = await api(app, "GET", `/api/export?dictionaryId=${app.dictionaryId}`);
  const { updatedAt } = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
  const first = await dataAttribute(list(page).locator(".root-entry-group").first(), "data-root-id");
  required(replacement.entries.find(({ id }) => id === first)).lemma = "aaaimported";
  await openView(page, "manager");
  await page.locator("#importInput").setInputFiles({
    name: "same.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(replacement)),
  });
  const written = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/import"));
  await page.locator(".app-dialog, dialog, [role=alertdialog], [role=dialog]").getByRole("button", { name: /覆盖/ }).click();
  await written;
  await expect(page.locator(".toast").filter({ hasText: "数据已导入" })).toBeVisible();
  await openView(page, "editor");
  // A replacement resets the entry context. Reopening root mode must
  // request the replaced list even if the ID and version have not changed.
  await expect(page.locator("#rootModeToggleButton")).toHaveAttribute("aria-pressed", "false");
  await toggleRootMode(page);
  await expect(list(page).locator(`.root-entry-group[data-root-id="${first}"]`)).toContainText("aaaimported");
  expect((await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`)).updatedAt).toBe(updatedAt);
});

test.describe("filter facts that cannot be read", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 500 POST .*\/filter-facts$|Test failure/] });

  test("are asked again by the next query, not by every key", async ({ page }) => {
    const facts = countReads(page, /\/filter-facts$/);
    await page.route((url) => url.pathname.endsWith("/filter-facts"), (route) => route.fulfill({
      status: 500, json: { error: { code: "test_failure", message: "Test failure" } },
    }));
    // The results would settle the facts, so they have to stay away.
    const results = await holdRequests(page, "GET", /\/entries$/);
    await openView(page, "tags");
    const refused = page.waitForEvent("requestfinished", (request) => request.url().endsWith("/filter-facts"));
    await page.getByRole("button", { name: "查看使用 n 的 8 个词条" }).click();
    await refused;
    await results.reach(1);
    await frame(page);
    expect(facts).toHaveLength(1);
    const typed = await page.evaluate(async () => {
      const input = document.querySelector<HTMLInputElement>("#searchInput")!;
      const started = performance.now();
      for (const text of ["a", "ab", "abc"]) {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      return performance.now() - started;
    });
    expect(typed).toBeLessThan(250);
    expect(facts).toHaveLength(1);
  });
});

test("filter results that arrive on another page select their first entry on return", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const selected = await dataAttribute(activeCard(page), "data-entry-id");
  const results = await holdRequests(page, "GET", /\/entries$/);
  await openView(page, "tags");
  await page.getByRole("button", { name: "查看使用 n 的 8 个词条" }).click();
  await results.reach(1);
  await openView(page, "tags");
  const details = countReads(page, /\/entries\/[^/]+$/);
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/entries"));
  await results.pass(0);
  const { items }: ApiResponse<"GET /api/dictionaries/:id/entries"> = await (await answered).json();
  const first = items[0].id;
  await frame(page);
  expect(first).not.toBe(selected);
  expect(details).toEqual([]);
  await openView(page, "editor");
  await expect(activeCard(page)).toHaveAttribute("data-entry-id", first);
  await expect(page.locator("#entryDetailPanel")).toHaveAttribute("aria-busy", "false");
  expect(results.count()).toBe(1);
});

test("a module saved on another page is queried once, on return", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const reads = countReads(page, /\/(entries|filter-facts)$/);
  await openView(page, "settings");
  await page.locator("#settingsView input[type=checkbox]").first().click();
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/settings"));
  await page.keyboard.press("Control+s");
  await saved;
  await frame(page);
  expect(reads).toEqual([]);
  await openView(page, "editor");
  await expect.poll(() => reads.length).toBe(1);
  await expect(cards(page).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(reads).toHaveLength(1);
});
