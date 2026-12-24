// Only events start the entry list's queries and choose its first entry. Drawing the list
// again reads the current state, and a write that ends after its page was left still brings
// the list back.
const { test, expect } = require("./support/fixtures");
const { api, getEntry, holdRequests, openView } = require("./support/app");

const list = (page) => page.locator("#entryList");
const cards = (page) => list(page).locator("[data-entry-id]");
const activeCard = (page) => list(page).locator(".active[data-entry-id]");
const frame = (page) => page.evaluate(() => new Promise(requestAnimationFrame));

// Every read the entry page can start on its own. Only the first window of a query has no offset.
function countReads(page, pattern = /\/(entries|root-groups|tag-registry|filter-facts)(\/.*)?$/) {
  const reads = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (!pathname.startsWith("/api/dictionaries/") || !pattern.test(pathname)) return;
    reads.push(`${request.method()} ${pathname}${searchParams.has("windowOffset") ? " window" : ""}`);
  });
  return reads;
}

async function toggleRootMode(page) {
  const arrived = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/root-groups"));
  await page.locator("#rootModeToggleButton").click();
  await arrived;
  await expect(list(page).locator(".root-entry-group").first()).toBeVisible();
}

// Language, density, layout and theme each draw the list or its cards again.
async function redraw(page) {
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
    const id = await activeCard(page).getAttribute("data-entry-id");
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
      else await page.locator("#sortSelect").selectOption("lemmaDesc", { force: true });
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
  const id = await activeCard(page).getAttribute("data-entry-id");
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
    const input = document.querySelector("#searchInput");
    input.value = "a";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#languageToggleButton").click();
    const entries = document.querySelector("#entryList");
    return [entries.querySelectorAll("[data-entry-id]").length, /Could not load/.test(entries.textContent)];
  });
  expect(failed).toBe(false);
  expect(shown).toBe(before);
  await expect(page.locator("#entryListStatusCount")).toContainText("result");
  await expect(page.locator("#entryListStatusCount")).not.toHaveAttribute("data-stale");
  expect(reads).toHaveLength(1);
});

const typeSearch = (page, text) => page.locator("#searchInput").evaluate((input, value) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}, text);

test("a search that had to wait its turn is sent as it was typed", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const queries = await holdRequests(page, "GET", /\/entries$/);
  const text = (index) => new URL(queries.route(index).request().url()).searchParams.get("q");
  await typeSearch(page, "a");
  await queries.reach(1);
  await typeSearch(page, "an");
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "true");
  await page.waitForTimeout(300);
  // The first answer lets the second search go while the next key's delay still runs.
  await typeSearch(page, "ang");
  await queries.pass(0);
  await queries.reach(2);
  expect(text(1)).toBe("an");
  await queries.pass(1);
  await queries.reach(3);
  expect(text(2)).toBe("ang");
  await queries.pass(2);
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
});

test("results that arrive while the search is being changed count when it is changed back", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  const queries = await holdRequests(page, "GET", /\/entries$/);
  await typeSearch(page, "a");
  await queries.reach(1);
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/entries"));
  await typeSearch(page, "ab");
  await queries.pass(0);
  await answered;
  await frame(page);
  await typeSearch(page, "a");
  await expect(page.locator("#entryListStatusCount")).toContainText("条结果");
  await expect(page.locator("#entryListStatusCount")).not.toHaveAttribute("data-stale");
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
  await page.waitForTimeout(300);
  expect(queries.count()).toBe(1);
});

test.describe("an entry that is gone", () => {
  test.use({ allowedConsoleErrors: [/^HTTP 404 GET |gone/] });

  test("leaves nothing selected until the user acts, whatever is drawn", async ({ page }) => {
    const card = activeCard(page);
    const id = await card.getAttribute("data-entry-id");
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

      const id = await activeCard(page).getAttribute("data-entry-id");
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
          return [...node.querySelectorAll("[data-entry-id]")].some((card) => {
            const box = card.getBoundingClientRect();
            return box.top < bottom && box.bottom > bottom - 60;
          });
        })).toBe(true);
      }).toPass({ timeout: 10000 });
      expect(reads.filter((read) => !read.endsWith("window"))).toHaveLength(1);
    });
  }

  // The write drops the detail as well. The rows on screen hide that until something draws it.
  async function moveBehindEditor(page) {
    const id = await activeCard(page).getAttribute("data-entry-id");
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

  async function switchLanguage(page, lang) {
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

async function scrollThrough(page, shares) {
  for (const share of shares) {
    await list(page).evaluate((node, value) => { node.scrollTop = node.scrollHeight * value; }, share);
    await frame(page);
    await frame(page);
    await page.waitForLoadState("networkidle");
    await expect(list(page).locator(".query-window-placeholder")).toHaveCount(0);
  }
}

async function sortDescending(page) {
  const sorted = page.waitForResponse((response) => new URL(response.url()).searchParams.get("sort") === "lemmaDesc");
  await page.locator("#entrySortButton").click();
  await page.getByRole("menuitemradio", { name: "Z → A" }).click();
  await sorted;
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
}

// Clicks the first card that is wholly in view and returns its entry.
function chooseVisibleCard(page) {
  return list(page).evaluate((node) => {
    const box = node.getBoundingClientRect();
    const card = [...node.querySelectorAll("[data-entry-id]")].find((item) => item.getBoundingClientRect().top > box.top + 60);
    card.click();
    return card.dataset.entryId;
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

  test("does not take the rows away once another one on screen is chosen", async ({ page }) => {
    await sortDescending(page);
    await scrollThrough(page, [0.05, 0.15, 0.25, 0.35, 0.02]);
    const locations = await holdRequests(page, "GET", /\/location$/);
    await page.locator("#focusEntryListButton").click();
    await locations.reach(1);
    const chosen = await chooseVisibleCard(page);
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", chosen);
    await page.waitForLoadState("networkidle");
    const reads = countReads(page, /\/entries$/);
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

  test("is found in the new results", async ({ page, app }) => {
    const id = await activeCard(page).getAttribute("data-entry-id");
    await sortDescending(page);
    await expect(activeCard(page)).toHaveCount(0);
    await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/entries`, {
      entry: { lemma: "ʒʒʒ", pronunciation: "", tags: [], definitions: [] },
    });
    const reads = countReads(page, /\/entries$/);
    await page.locator("#focusEntryListButton").click();
    await expect(activeCard(page)).toBeInViewport();
    await expect(activeCard(page)).toHaveAttribute("data-entry-id", id);
    expect(reads.filter((read) => !read.endsWith("window"))).toHaveLength(1);
    await scrollThrough(page, [0]);
    await expect(cards(page).first()).toContainText("ʒʒʒ");
  });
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
      const input = document.querySelector("#searchInput");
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
  const selected = await activeCard(page).getAttribute("data-entry-id");
  const results = await holdRequests(page, "GET", /\/entries$/);
  await openView(page, "tags");
  await page.getByRole("button", { name: "查看使用 n 的 8 个词条" }).click();
  await results.reach(1);
  await openView(page, "tags");
  const details = countReads(page, /\/entries\/[^/]+$/);
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/entries"));
  await results.pass(0);
  const first = (await (await answered).json()).items[0].id;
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
