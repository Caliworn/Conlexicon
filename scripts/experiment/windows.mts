import { required } from "../test-assertions.mts";
import type { Experiment } from "./context.mts";
// An identical external probe on both releases. It reads the same DOM
// geometry as a user sees. No controller internals or test-only app paths.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { openView } from "../../e2e/support/app.ts";

declare global {
  interface Window { sampleList: ReturnType<typeof instrument> }
}

function instrument() {
  performance.setResourceTimingBufferSize(3000);
  const long: PerformanceEntry[] = [];
  if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
    new PerformanceObserver(set => long.push(...set.getEntries())).observe({ type: "longtask" });
  }
  const frame = () => new Promise(requestAnimationFrame);
  const select = (mode: string) => document.getElementById(mode === "corpus" ? "corpusItemList" : "entryList");
  function rows(mode: string) {
    const list = select(mode);
    if (!list || !list.clientHeight) return null;
    const rect = list.getBoundingClientRect();
    const cards = list.querySelectorAll<HTMLElement>(mode === "corpus" ? ".corpus-item-card" :
      "[data-entry-id],.query-window-placeholder,.root-derived-placeholder");
    const inset = parseFloat(getComputedStyle(list).getPropertyValue("--edge-fade-size")) || 0;
    const visible = [];
    let loading = false;
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      if (box.bottom <= rect.top + 1 || box.top >= rect.bottom) continue;
      const id = card.dataset.entryId || card.dataset.corpusItemId;
      if (!id) loading = true;
      else visible.push({ id, offset: Math.round(box.top - rect.top), bottom: box.bottom - rect.top });
    }
    return {
      id: visible[0]?.id, offset: visible[0]?.offset,
      anchor: visible.find(card => card.bottom > inset + 0.5)?.id, visible: visible.length, cards: cards.length, loading: !visible.length || loading,
      scrollTop: list.scrollTop, height: list.scrollHeight, viewport: list.clientHeight,
    };
  }
  const oldest: Record<string, number> = { entry: 0 };
  for (const [mode, selector] of [["root", "#rootModeToggleButton"], ["corpus", '[data-view="corpus"]']]) {
    document.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest(selector)) oldest[mode] = performance.now();
    }, true);
  }
  const first: Record<string, NonNullable<ReturnType<typeof rows>> & { ms: number }> = {};
  function watch() {
    for (const mode of Object.keys(oldest)) {
      if (first[mode] || (mode === "root" && !document.querySelector("#entryList .root-entry-group"))) continue;
      const found = rows(mode);
      if (found && !found.loading) first[mode] = { ms: Math.round(performance.now() - oldest[mode]), ...found };
    }
    if (!first.corpus) requestAnimationFrame(watch);
  }
  requestAnimationFrame(watch);

  async function stable(mode: string) {
    let last = "", start = performance.now(), same = 0, since = start;
    // The renderer throttles scroll projection at 50ms. Read beyond two
    // such intervals AND four equal frames, with actual loaded identities.
    while (performance.now() - start < 15000) {
      await frame();
      const state = rows(mode);
      const key = JSON.stringify(state);
      if (state && !state.loading && key === last) {
        if (++same >= 4 && performance.now() - since >= 100) {
          return { ...state, nodes: select(mode)!.querySelectorAll("*").length };
        }
      } else {
        same = 0;
        since = performance.now();
      }
      last = key;
    }
    throw new Error(mode + " did not settle on visible rows: " + last);
  }

  async function roll(mode: string) {
    const list = select(mode)!;
    const durations: number[] = [];
    let worst = 0, blanks = 0, loading = 0, previous = await frame();
    // Exactly 60 scroll updates, one on each animation frame. A moving
    // window can miss a frame even if the final DOM appears correct.
    for (let i = 0; i < 60; i++) {
      list.scrollTop += 142;
      const now = await frame();
      durations.push(now - previous);
      previous = now;
      const view = rows(mode)!;
      if (!view.visible) blanks++;
      if (view.loading) loading++;
      worst = Math.max(worst, view.cards);
    }
    durations.sort((a, b) => a - b);
    return {
      frames: durations.length, blanks, loadingFrames: loading, peakCards: worst,
      frameMedian: Math.round(durations[29]), frameP95: Math.round(durations[56]), frameMax: Math.round(durations.at(-1)!),
    };
  }
  let begin: number;
  const probe = {
    first, stable, roll,
    begin() { begin = performance.now(); },
    end() {
      const elapsed = Math.round(performance.now() - begin);
      const tasks = long.filter(entry => entry.startTime >= begin);
      return {
        ms: elapsed, longTasks: tasks.length, longestTask: Math.round(Math.max(0, ...tasks.map(task => task.duration))),
      };
    },
  };
  window.sampleList = probe;
  return probe;
}

export default async function windows({ page, go, settle, emit }: Experiment) {
  const reads: { endpoint: string; offset: number }[] = [];
  page.on("request", item => {
    const { pathname, searchParams } = new URL(item.url());
    const endpoint = pathname.split("/").slice(4).join("/");
    if (item.method() !== "GET" || !endpoint) return;
    if (/^(entries|root-groups|corpus\/items)(\/|$)/.test(endpoint)) reads.push({
      endpoint: endpoint.replace(/\/[^/]*-7a4f[^/]*$/, "/:id"),
      offset: Number(searchParams.get("windowOffset") || searchParams.get("offset")),
    });
  });
  await page.addInitScript(instrument);
  await page.setViewportSize({ width: 1280, height: 1000 });
  for (const mode of ["entry", "root", "corpus"]) {
    const firstAt = reads.length;
    const isCorpus = mode === "corpus";
    const list = page.locator(isCorpus ? "#corpusItemList" : "#entryList");
    const loaded = () => page.evaluate(key => window.sampleList.stable(key), mode);
    const scroll = (top: number) => list.evaluate((node, y) => { node.scrollTop = y; }, top);
    async function action(name: string, fn: () => Promise<object | void>) {
      const start = reads.length;
      await page.evaluate(() => window.sampleList.begin());
      const extra = await fn();
      const after = await loaded();
      const costs = await page.evaluate(() => window.sampleList.end());
      emit({ action: name, mode, ...costs, ...after, ...extra, reads: reads.slice(start) });
      return after;
    }
    if (mode === "entry") await go();
    else if (mode === "root") await page.locator("#rootModeToggleButton").click();
    else await openView(page, "corpus");
    await page.waitForFunction(key => Boolean(window.sampleList.first[key]), mode);
    const first = await page.evaluate(key => window.sampleList.first[key], mode);
    await settle(page);
    const initial = await loaded();
    emit({ action: "first", mode, ...initial, ms: first.ms, first, reads: reads.slice(firstAt) });
    await action("scroll", () => page.evaluate(key => window.sampleList.roll(key), mode));

    if (!isCorpus) {
      const rail = page.locator(".list-navigator");
      await rail.hover();
      await rail.locator(".list-navigator-label").first().waitFor();
      const box = required(await rail.boundingBox());
      const move = (ratio: number) => page.mouse.move(box.x + box.width / 2, box.y + ratio * box.height);
      await move(0.03);
      await action("drag", async () => {
        await page.mouse.down();
        for (let i = 1; i <= 20; i++) await move(0.03 + i * 0.04);
        await page.mouse.up();
        const pos = await list.evaluate(node => node.scrollTop / node.scrollHeight);
        assert.ok(pos > 0.5, "drag did not travel past midpoint");
        return { fraction: +pos.toFixed(3) };
      });
      await page.mouse.move(1, 1);
      await action("locate", async () => {
        await page.locator("#focusEntryListButton").click();
        await expect(list.locator(".entry-card.active").first()).toBeInViewport({ timeout: 15000 });
      });
    } else {
      await action("locate", async () => {
        await scroll(Math.round(initial.height * 0.91));
        await loaded();
        const id = (await loaded()).id;
        await list.locator('[data-corpus-item-id="' + id + '"]').click();
        await expect(list.locator('[aria-current="true"][data-corpus-item-id="' + id + '"]')).toBeInViewport();
        await page.locator("#corpusContentInput").waitFor();
        return { selected: id };
      });
    }
    const at = Math.round(initial.height * 0.25);
    for (let step = 0; step <= 6; step++) {
      await scroll(at + 700 * step);
      await loaded();
    }
    await scroll(at);
    const before = await loaded();
    const away = await action("evict", async () => {
      for (const share of [0.45, 0.55, 0.65, 0.75, 0.85, 0.95]) {
        await scroll(Math.round(initial.height * share));
        await loaded();
      }
    });
    const readAt = reads.length;
    await action("return", async () => {
      await scroll(at);
      const after = await loaded();
      return {
        same: before.id === after.id, drift: after.offset - before.offset, heightDrift: after.height - away.height,
        before: { id: before.id, offset: before.offset }, reloaded: reads.length > readAt,
      };
    });
    for (const density of ["compact", "comfortable"]) {
      const current = await loaded();
      await page.locator("#skinToggleButton").click();
      await action("density-" + density, async () => {
        await page.locator('[data-density-option="' + density + '"]').click();
        await expect(page.locator("body")).toHaveAttribute("data-density", density);
        await page.locator("#skinPickerMenu").waitFor({ state: "hidden" });
        const next = await loaded();
        const key = isCorpus ? "data-corpus-item-id" : "data-entry-id";
        const selected = list.locator("[" + key + '="' + current.anchor + '"]').first();
        const stillVisible = await selected.count() > 0 && await selected.evaluate(node => {
          const card = node.getBoundingClientRect();
          const rect = node.closest("#corpusItemList,#entryList")!.getBoundingClientRect();
          return card.bottom > rect.top && card.top < rect.bottom;
        });
        return { priorAnchor: current.anchor, same: current.anchor === next.anchor, stillVisible };
      });
    }
    if (!isCorpus) {
      // The selected first item is now beyond the cold end of the reversed
      // query. Unlike the warm return above this requires a server location.
      const dropdown = page.locator("#entrySortButton");
      const active = list.locator(".entry-card.active").first();
      async function order(reverse: boolean) {
        const first = (await loaded()).id;
        await dropdown.click();
        await page.getByRole("menuitemradio", { name: reverse ? "Z → A" : "A → Z" }).click();
        await expect(dropdown).toHaveAccessibleName(reverse ? /Z → A/ : /A → Z/);
        await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false");
        await expect.poll(async () => (await loaded()).id).not.toBe(first);
        await scroll(0);
        await loaded();
      }
      await order(true);
      const deep = await action("locate-deep", async () => {
        await page.locator("#focusEntryListButton").click();
        await expect(active).toBeInViewport({ timeout: 15000 });
        return { selected: await active.getAttribute("data-entry-id") };
      });
      assert.ok(deep.scrollTop > deep.height / 2, "located the initial choice in the lower half");
      await order(false);
    }
  }
}
