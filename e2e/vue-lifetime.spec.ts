// Use the production Vue application's unmount, without an extra hook in
// the product. Weak references detect state retained outside the live tree.
import type { TestServer } from "../scripts/test-server.mts";
import type { App } from "vue";
import { required } from "../scripts/test-assertions.mts";
import type { ApiResponse } from "../lib/api-contract.mts";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { dataAttribute, api, getEntry, holdRequests, openView } from "./support/app.ts";

declare global {
  interface Window { retired: [string, WeakRef<Element>][] }
}

async function release(page: Page) {
  await page.evaluate(() => {
    window.retired = ["appShell", "entryList", "dictionaryForm"].map(id =>
      [id, new WeakRef(document.getElementById(id)!)]);
    document.querySelector<HTMLElement & { __vue_app__: App }>("#conlexicon")!.__vue_app__.unmount();
  });
  await expect(page.locator("#conlexicon")).toBeEmpty();
  await expect(page.locator("dialog,.view,.entry-context-menu,[data-liquid-glass-role]")).toHaveCount(0);
}

async function collect(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    return await page.evaluate(() => window.retired.filter(([, ref]) => ref.deref()).map(([id]) => id));
  } finally {
    await cdp.detach();
  }
}

test("unmount releases the workspace, its global controls and the network overlay", async ({ page }) => {
  await page.locator("#editEntryButton").click();
  await page.locator("#cancelEditButton").click();
  await page.waitForLoadState("networkidle");
  // Exercise an unmount inside the graph's enter transition. Vue starts
  // listening for transitionend after two animation frames.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await page.locator("#openLexicalNetworkButton").click();
  await page.locator(".network-svg-node.focus").waitFor();
  await page.clock.runFor(48);
  const after: string[] = [];
  page.on("request", item => after.push(item.url()));
  await release(page);
  await page.keyboard.press("Control+Enter");
  await page.setViewportSize({ width: 375, height: 610 });
  expect(after).toEqual([]);
  expect(page.workers()).toHaveLength(0);
  // A removed SVG cannot send transitionend. Vue's fallback keeps each
  // target until the longest CSS transition (300 ms) plus one millisecond.
  // Advance only that deadline, then check all three weak references once.
  await page.clock.runFor(301);
  await page.clock.resume();
  expect(await collect(page)).toEqual([]);
  expect(page.workers()).toHaveLength(0);
  expect(after).toEqual([]);
});

test("unmount releases the glass worker and media listeners while the skin is active", async ({ page }) => {
  await page.locator("#skinToggleButton").click();
  await page.locator('[data-skin-option="liquid-glass"]').click();
  await expect(page.locator("#skinToggleButton")).toBeEnabled();
  await expect(page.locator('[data-liquid-glass-optics="ready"]').first()).toBeAttached();
  await expect.poll(() => page.workers().length).toBe(1);
  await release(page);
  await expect.poll(() => page.workers().length).toBe(0);
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ width: 799, height: 610 });
  await page.emulateMedia({ forcedColors: "none" });
  expect(await collect(page)).toEqual([]);
  await expect(page.locator("body")).not.toHaveAttribute("data-liquid-glass-optics-quality");
  expect(page.workers()).toHaveLength(0);
});

test("an entry already committed before unmount stays saved without reviving reads or views", async ({ page, app }) => {
  const id = await dataAttribute(page.locator("#entryList .entry-card.active"), "data-entry-id");
  const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
  await page.locator("#editEntryButton").click();
  await page.locator("#notesInput").fill("saved before component retirement");
  await page.keyboard.press("Control+s");
  await writes.reach(1);
  const route = writes.route(0);
  const response = await route.fetch();
  expect(response.ok()).toBe(true);
  expect((await getEntry(app, id)).notes).toBe("saved before component retirement");
  const after: string[] = [];
  page.on("request", item => after.push(item.url()));
  await release(page);
  const complete = page.waitForResponse(item => item.request().method() === "PUT" && item.url().endsWith("/entries/" + id));
  await route.fulfill({ response });
  await (await complete).finished();
  expect(await collect(page)).toEqual([]);
  await expect(page.locator("#conlexicon")).toBeEmpty();
  expect(after).toEqual([]);
  expect(writes.count()).toBe(1);
  expect((await getEntry(app, id)).notes).toBe("saved before component retirement");
});

function fromWorkspace(read: (data: ApiResponse<"GET /api/dictionaries/:id">) => string | undefined) {
  return async (app: TestServer) => read(await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`));
}

const pending: [string, RegExp, (page: Page) => Promise<void>, (app: TestServer) => Promise<string | undefined>][] = [
  ["manager", /\/meta$/, async (page: Page) => page.locator("#dictionaryNameInput").fill("changed"), fromWorkspace(data => data.name)],
  ["settings", /\/settings$/, async (page: Page) => page.locator("#searchHighlightInput").uncheck(), fromWorkspace(data => data.settings.searchHighlight ? "old" : "changed")],
  ["docs", /\/docs$/, async (page: Page) => page.locator("#docsMarkdownInput").fill("changed"), fromWorkspace(data => data.docs.markdown)],
  ["morphology-tables", /\/morphology$/, async (page: Page) => {
    const panel = page.locator("#morphologyTablesPanel");
    await panel.locator(".morphology-table-card").first().click();
    await panel.getByRole("textbox", { name: "标题", exact: true }).fill("changed");
  }, fromWorkspace(data => data.morphology.slots[0].tables[0].title)],
  ["tags", /\/tag-registry\/changes$/, async (page: Page) => {
    await page.getByRole("textbox", { name: "loan 的显示名", exact: true }).fill("changed");
  }, async app => {
    const { tags } = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}/tag-registry`);
    return required(tags.find(tag => tag.tag === "loan")).displayLabel;
  }],
];

for (const [view, endpoint, change, stored] of pending) {
  test("late " + view + " commit cannot draw or navigate after unmount", async ({ page, app }) => {
    const method = view === "tags" ? "POST" : "PUT";
    const writes = await holdRequests(page, method, endpoint);
    await openView(page, view);
    await change(page);
    await page.keyboard.press(view === "tags" ? "Enter" : "Control+s");
    await writes.reach(1);
    const response = await writes.route(0).fetch();
    expect(response.ok()).toBe(true);
    expect(await stored(app)).toBe("changed");
    await openView(page, "analysis");
    const after: string[] = [];
    page.on("request", item => after.push(item.url()));
    await release(page);
    const completed = page.waitForResponse(item => item.request().method() === method && endpoint.test(new URL(item.url()).pathname));
    await writes.route(0).fulfill({ response });
    await (await completed).finished();
    const retained = await collect(page);
    expect(after).toEqual([]);
    expect(writes.count()).toBe(1);
    expect(retained).toEqual([]);
  });
}

test("closing the network releases its SVG while the surrounding workspace stays open", async ({ page }) => {
  await page.evaluate(() => { window.retired = []; });
  for (let i = 1; i <= 3; i++) {
    await page.locator("#openLexicalNetworkButton").click();
    await page.locator(".network-svg-node.focus").waitFor();
    await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === "running"
      && Number.isFinite(a.effect?.getComputedTiming().endTime)));
    await page.evaluate(n => {
      window.retired.push(["graph " + n, new WeakRef(document.getElementById("networkSvg")!)]);
    }, i);
    await page.keyboard.press("Escape");
    await expect(page.locator("#networkSvg")).toHaveCount(0);
    await expect(page.locator("#openLexicalNetworkButton")).toBeFocused();
  }
  expect(await collect(page)).toEqual([]);
  await expect(page.locator("#editEntryButton")).toBeEnabled();
});

async function rememberRows(page: Page, selector: string) {
  await page.evaluate(query => {
    window.retired = [...document.querySelectorAll(query)].map((node, index) =>
      [node.className + " " + index, new WeakRef(node)]);
  }, selector);
}

test("filtering away groups and linked examples releases their corpus rows", async ({ page }) => {
  await openView(page, "corpus");
  const list = page.locator("#corpusItemList");
  await list.locator(".corpus-item-link-count").first().waitFor();
  await list.locator(".corpus-group-header").first().waitFor();
  await rememberRows(page, "#corpusItemList .virtual-list-row");
  await page.locator("#corpusSearchInput").fill("intentionally-no-such-sentence");
  await expect(list.locator(".corpus-empty-list")).toHaveText("没有匹配的语料");
  await expect(list.locator(".virtual-list-row")).toHaveCount(0);
  expect(await collect(page)).toEqual([]);
  await page.locator("#corpusSearchInput").clear();
  await list.locator(".corpus-item-link-count").first().waitFor();
});

test("returning to ordinary mode releases the old root disclosure rows", async ({ page }) => {
  const change = page.locator("#rootModeToggleButton");
  await change.click();
  const roots = page.locator("#entryList .root-entry-group");
  await roots.locator(".root-toggle-button").first().waitFor();
  await rememberRows(page, "#entryList .root-entry-group");
  await change.click();
  await page.locator("#entryList .entry-card").first().waitFor();
  await expect(roots).toHaveCount(0);
  expect(await collect(page)).toEqual([]);
  await expect(page.locator("#editEntryButton")).toBeEnabled();
});
