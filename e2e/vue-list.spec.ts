// Targeted checks after migration, also runnable against a clean BASE checkout.
import { record } from "../scripts/test-assertions.mts";
import type { EntryOverview } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import type { TestServer } from "../scripts/test-server.mts";
import { test, expect } from "./support/fixtures.ts";
import { boxOf, holdRequests, openView, replaceFixture } from "./support/app.ts";

const list = (page: Page) => page.locator("#entryList");
const active = (page: Page) => list(page).locator(".entry-card.active");

async function letters(page: Page, app: TestServer, withDerived = false) {
  const entries = Array.from("bcde").flatMap(letter => Array.from({ length: 300 }, (_, i) => {
    const lemma = letter + String(i).padStart(3, "0");
    return { id: "r-" + lemma, lemma };
  }));
  if (withDerived) {
    entries.push(...entries.map(parent => ({
      id: "x-" + parent.lemma, lemma: "x" + parent.lemma,
      etymology: { sources: [{ entryId: parent.id, text: parent.lemma }] },
    })));
  }
  await replaceFixture(page, app, { id: app.dictionaryId, name: "Letters", entries });
  await expect(page.locator("#displayLemma")).toHaveText("b000");
}
async function toggle(page: Page, root: boolean) {
  await page.locator("#rootModeToggleButton").click();
  await expect(list(page).locator(".root-entry-group").first()).toBeVisible({ visible: root });
  await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
}
async function jump(page: Page, label: string) {
  await page.locator(".list-navigator").hover();
  const tick = page.locator(".list-navigator-label", { hasText: new RegExp(`^${label}$`, "i") });
  await expect(tick).toBeVisible();
  const box = await boxOf(tick);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function settle(page: Page) {
  // The list measures visible cards and stabilizes anchors for up to eight frames.
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    for (let frame = 0; frame < 10; frame++) await new Promise(requestAnimationFrame);
  });
}
async function exact(page: Page, lemma: string) {
  await settle(page);
  const card = list(page).locator(`[data-entry-id="r-${lemma}"]`).first();
  await expect(card).toBeInViewport();
  const { top, inset } = await card.evaluate(node => {
    const container = node.closest("#entryList")!;
    return {
      top: node.getBoundingClientRect().top - container.getBoundingClientRect().top,
      inset: parseFloat(getComputedStyle(container).getPropertyValue("--edge-fade-size")),
    };
  });
  // Allow the card's padding and rounding, never a preceding short card.
  expect(top).toBeGreaterThanOrEqual(-1);
  expect(top).toBeLessThanOrEqual(inset + 10);
}
async function topBucket(page: Page, expected: string) {
  const nav = page.locator(".list-navigator");
  await nav.hover();
  await expect(page.locator(".list-navigator-label").first()).toBeVisible();
  await nav.hover({ position: { x: 2, y: 1 } });
  await expect(page.locator(".list-navigator-bubble strong")).toHaveText(expected);
  await page.mouse.move(0, 0);
}

for (const root of [false, true]) {
  const name = root ? "root" : "entry";
  test("a delayed b001 detail cannot move the " + name + " list after switching modes and jumping to d", async ({ page, app }) => {
    await letters(page, app);
    if (!root) await toggle(page, true);
    const held = await holdRequests(page, "GET", /\/entries\/r-b001$/);
    await list(page).locator('[data-entry-id="r-b001"]').click();
    await held.reach(1);
    await toggle(page, root);
    await jump(page, "d");
    await expect(list(page).locator('[data-entry-id="r-d000"]')).toBeInViewport();
    await held.pass(0);
    await expect(page.locator("#displayLemma")).toHaveText("b001");
    await settle(page);
    await expect(list(page).locator('[data-entry-id="r-d000"]')).toBeInViewport();
    expect(held.count()).toBe(1);
  });

  test("a tick aligns the first short card in the " + name + " list", async ({ page, app }) => {
    await letters(page, app);
    if (root) await toggle(page, true);
    await jump(page, "d");
    await exact(page, "d000");
  });

  test.describe(name + " list rebuilt after a write in another tab", () => {
    test.use({ allowedConsoleErrors: [/^HTTP 409 GET .*\/(entries|root-groups)$/] });
    test("refreshes the saved overview and dictionary counts on addition and deletion", async ({ page, app }) => {
      test.setTimeout(60000);
      await letters(page, app);
      await page.locator("#entrySortButton").click();
      await page.getByRole("menuitemradio", { name: "Z → A" }).click();
      await expect(list(page).locator('[data-entry-id="r-e299"]')).toBeVisible();
      if (root) await toggle(page, true);
      await expect(active(page)).toHaveCount(0);
      // A73 requires a cached overview *before* the second tab writes.
      await topBucket(page, "e");
      const other = await page.context().newPage();
      const errors: string[] = [];
      other.on("pageerror", error => errors.push(error.message));
      other.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      try {
        await other.goto(app.url);
        await expect(other.locator("#displayLemma")).toHaveText("b000");
        await other.keyboard.press("Control+Shift+Enter");
        await other.locator("#lemmaInput").fill("z000");
        await other.keyboard.press("Control+s");
        await expect(other.locator("#displayLemma")).toHaveText("z000");
        await page.locator("#focusEntryListButton").click();
        await expect(active(page)).toBeInViewport();
        await expect(active(page)).toHaveAttribute("data-entry-id", "r-b000");
        await topBucket(page, "z");
        await expect(page.locator("#dictionaryMeta")).toContainText("1201 个词条 · 1201 个词根");
        await jump(page, "d");
        await exact(page, "d299");
        await other.locator("#editEntryButton").click();
        await other.locator("#deleteEntryButton").click();
        await other.locator("#confirmAcceptButton").click();
        await expect(other.locator("#dictionaryMeta")).toContainText("1200 个词条 · 1200 个词根");

        // Force a real out-of-window read. SQLite rejects the old cursor.
        const stale = page.waitForResponse(response => response.status() === 409);
        await list(page).evaluate(el => { el.scrollTop = el.scrollHeight * 0.6; });
        expect(record(record(await (await stale).json()).error).code).toBe("query_cursor_stale");
        await expect(page.locator("#dictionaryMeta")).toContainText("1200 个词条 · 1200 个词根");
        await topBucket(page, "e");
        await jump(page, "d");
        await exact(page, "d299");
        await openView(page, "manager");
        await expect(page.locator(".dictionary-manager-card.selected small")).toHaveText("1200 个词条 · 1200 个词根");
        await page.locator("#deleteDictionaryButton").click();
        await expect(page.locator("#confirmDialog")).toContainText("1200 个词条");
        await page.keyboard.press("Escape");
        expect(errors).toEqual([]);
      } finally {
        await other.close();
      }
    });
  });
}

for (const root of [false, true]) {
  const name = root ? "root" : "entry";
  test("a paused " + name + " drag reads the visible page and defers its neighbours until release", async ({ page, app }) => {
    await letters(page, app, root);
    if (root) {
      await toggle(page, true);
      await page.locator("#expandAllRootsButton").click();
      await expect(list(page).locator(".derived-entry-row").first()).toBeVisible();
    }
    const nav = page.locator(".list-navigator");
    await nav.hover();
    await expect(nav.locator(".list-navigator-label").first()).toBeVisible();
    await settle(page);
    const box = await boxOf(nav);
    const offsets: number[] = [];
    const path = root ? "/root-groups" : "/entries";
    page.on("request", item => {
      const url = new URL(item.url());
      if (url.pathname.endsWith(path)) offsets.push(Number(url.searchParams.get("windowOffset")));
    });
    const move = (ratio: number) => page.mouse.move(box.x + box.width / 2, box.y + ratio * box.height);
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await move(0.01);
    await page.mouse.down();
    await move(0.54);
    await page.clock.runFor(64);
    await expect.poll(() => offsets).toContain(600);
    await page.clock.resume();
    await settle(page);
    await expect(nav).toHaveClass(/\bdragging\b/);
    await expect(list(page).locator('[data-entry-id^="r-d"]').first()).toBeVisible();
    if (root) {
      // A paused drag may need a second fetch for the open groups inside
      // the new window. That is a visible read, not a neighbour prefetch.
      await expect(list(page).locator('.derived-entry-row[data-entry-id^="x-d"]').first()).toBeVisible();
    }
    expect(offsets).toEqual([600]);
    const step = root ? 100 : 200;
    await page.mouse.up();
    await expect(nav).not.toHaveClass(/\bdragging\b/);
    await expect.poll(() => offsets.length).toBe(3);
    await settle(page);
    expect(offsets.slice().sort((a, b) => a - b)).toEqual([600 - step, 600, 600 + step]);
    await expect(page.locator("#displayLemma")).toHaveText("b000");
  });
  test("the " + name + " navigator holds intermediate windows, reads on a pause and loads the release", async ({ page, app }) => {
    await letters(page, app);
    if (root) await toggle(page, true);
    const nav = page.locator(".list-navigator");
    await nav.hover();
    await expect(nav.locator(".list-navigator-label").first()).toBeVisible();
    await settle(page);
    const box = await boxOf(nav);
    const move = (ratio: number) => page.mouse.move(box.x + box.width / 2, box.y + ratio * box.height);
    const requests: number[] = [];
    const path = root ? "/root-groups" : "/entries";
    page.on("request", item => {
      const url = new URL(item.url());
      if (url.pathname.endsWith(path)) requests.push(Number(url.searchParams.get("windowOffset")));
    });
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await move(0.01);
    await page.mouse.down();
    await move(0.47);
    await page.clock.runFor(24);
    await move(0.54);
    await page.clock.runFor(24);
    await expect(nav).toHaveClass(/\bdragging\b/);
    await expect(page.locator(".list-navigator-bubble strong")).toHaveText("d");
    expect(await list(page).evaluate(el => el.scrollTop / el.scrollHeight)).toBeGreaterThan(0.4);
    expect(requests).toEqual([]);
    // The navigator releases its hold at 50ms after the last pointer move.
    await page.clock.runFor(32);
    await expect.poll(() => requests).toContain(600);
    await expect(nav).toHaveClass(/\bdragging\b/);
    await page.clock.resume();
    await settle(page);
    await expect(list(page).locator('[data-entry-id^="r-d"]').first()).toBeVisible();
    const initial = requests.slice();
    const last = root ? 1100 : 1000;
    expect(initial).not.toContain(last);
    // A very quick release must also apply the pending movement.
    await page.clock.pauseAt(Date.now() + 5000);
    await move(0.999);
    await page.mouse.up();
    await page.clock.resume();
    await expect(nav).not.toHaveClass(/\bdragging\b/);
    await expect(list(page).locator('[data-entry-id="r-e299"]')).toBeInViewport();
    await settle(page);
    expect(requests.filter(offset => offset === last)).toHaveLength(1);
    await expect(page.locator("#displayLemma")).toHaveText("b000");
    expect(await list(page).locator("[data-entry-id]").count()).toBeLessThan(80);
  });
}

test.describe("an incomplete entry overview", () => {
  test.use({ allowedConsoleErrors: [/^Entry list overview request failed Error: Incomplete overview\b/] });
  test("keeps its thumb and retries on a new hover after malformed segment totals", async ({ page, app }) => {
    await letters(page, app);
    const nav = page.locator(".list-navigator");
    const reads = await holdRequests(page, "GET", /\/entry-overview$/);
    await nav.hover();
    await reads.reach(1);
    const result = await reads.route(0).fetch<EntryOverview>();
    const json = await result.json();
    json.total++;
    const rejected = page.waitForEvent("console", { predicate: event => event.text().includes("Incomplete overview") });
    await reads.route(0).fulfill({ response: result, json });
    await rejected;
    await expect(nav.locator(".list-navigator-thumb")).toBeVisible();
    await expect(nav.locator(".list-navigator-label")).toHaveCount(0);
    await list(page).evaluate(el => { el.scrollTop = 500; });
    await settle(page);
    expect(reads.count()).toBe(1);
    await page.mouse.move(0, 0);
    await nav.hover();
    await reads.reach(2);
    await reads.pass(1);
    await jump(page, "d");
    await exact(page, "d000");
    expect(reads.count()).toBe(2);
  });
});

// Manual scrolling revokes a pending location, but leaves the selected
// detail intact. The user can explicitly request a new location afterwards.
function manualNavigation(mode: string, root: boolean, method: string) {
  test("manual " + method + " while locating a distant " + mode + " entry keeps the new viewport", async ({ page, app }) => {
    await letters(page, app);
    await page.locator("#entrySortButton").click();
    await page.getByRole("menuitemradio", { name: "Z → A" }).click();
    await expect(list(page).locator('[data-entry-id="r-e299"]')).toBeInViewport();
    if (root) await toggle(page, true);
    await settle(page);
    const held = await holdRequests(page, "GET", /\/location$/);
    await page.locator("#focusEntryListButton").click();
    await held.reach(1);
    const position = () => list(page).evaluate(node => node.scrollTop);
    if (method === "PageDown") {
      await list(page).locator('[data-entry-id="r-e299"]').press("PageDown");
    } else if (method === "touch") {
      const session = await page.context().newCDPSession(page);
      const box = await boxOf(list(page));
      const finger = (progress: number) => [{ x: box.x + box.width / 2, y: box.y + box.height * (0.85 - 0.65 * progress) }];
      try {
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: finger(0) });
        for (let i = 1; i <= 12; i++) {
          await page.evaluate(() => new Promise(requestAnimationFrame));
          await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: finger(1 - (1 - i / 12) ** 2) });
        }
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } finally {
        await session.detach();
      }
    } else {
      await (method === "rail" ? page.locator(".list-navigator") : list(page)).hover();
      await page.mouse.wheel(0, 420);
    }
    await expect.poll(position).toBeGreaterThan(100);
    // Edge can animate keyboard scrolling. Sample the user's choice
    // after the scroll motion, while the location is still held.
    await page.evaluate(async () => {
      const node = document.getElementById("entryList")!;
      let y = node.scrollTop;
      for (let same = 0; same < 5;) {
        await new Promise(requestAnimationFrame);
        same = node.scrollTop === y ? same + 1 : 0;
        y = node.scrollTop;
      }
    });
    const moved = await position();
    const response = page.waitForResponse(item => new URL(item.url()).pathname.endsWith("/location"));
    await held.pass(0);
    expect((await response).status()).toBe(200);
    await settle(page);
    expect(await position()).toBe(moved);
    await expect(page.locator("#displayLemma")).toHaveText("b000");
    expect(held.count()).toBe(1);
    await page.locator("#focusEntryListButton").click();
    if (root) {
      // The new viewport changes the nearest-group input. This second
      // deliberate request must use that position and get a real reply.
      await held.reach(2);
      const near = (i: number) => Number(new URL(held.route(i).request().url()).searchParams.get("nearGroupIndex"));
      expect(near(1)).toBeGreaterThan(near(0));
      await held.pass(1);
    }
    await expect(active(page)).toBeInViewport();
    await expect(active(page)).toHaveAttribute("data-entry-id", "r-b000");
  });
}

manualNavigation("ordinary", false, "wheel");
manualNavigation("root", true, "rail");
manualNavigation("root", true, "PageDown");
test.describe("touch gestures", () => {
  test.use({ hasTouch: true });
  manualNavigation("ordinary", false, "touch");
  manualNavigation("root", true, "touch");
});
