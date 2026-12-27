import type { CDPSession, Page } from "@playwright/test";
import type { App } from "vue";
import type { Experiment } from "./context.mts";
// Compare equivalent resting states after repeated visits, not a single heap
// snapshot. Diagnostic instruments exist only in the comparison context.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { api, openView } from "../../e2e/support/app.ts";

declare global {
  interface Window { retirementProbe: ReturnType<typeof instrument> }
}

type ObserverStats = { alive: number; observing: number; targets: number; detached: number };
type Tracked = { targets: Set<WeakRef<Node>> };

function instrument() {
  const pools: Record<string, Set<WeakRef<Tracked>>> = {};
  for (const name of ["ResizeObserver", "MutationObserver", "IntersectionObserver"] as const) {
    // Forward the native constructor arguments unchanged. The three
    // observer APIs share observe/disconnect, only two have unobserve.
    const Native: new (...args: never[]) => {
      observe(target: Node, options?: ResizeObserverOptions | MutationObserverInit): void;
      unobserve?(target: Node): void;
      disconnect(): void;
    } = window[name];
    if (!Native) continue;
    const pool = pools[name] = new Set<WeakRef<Tracked>>();
    // An observed element can itself be retired, so hold both sides weakly.
    const Observed = class extends Native {
      targets = new Set<WeakRef<Node>>();
      constructor(...args: never[]) {
        super(...args);
        pool.add(new WeakRef(this));
      }
      observe(target: Node, ...args: [options?: ResizeObserverOptions | MutationObserverInit]) {
        super.observe(target, ...args);
        if (![...this.targets].some(ref => ref.deref() === target)) this.targets.add(new WeakRef(target));
      }
      unobserve(target: Node) {
        super.unobserve!(target);
        for (const ref of this.targets) if (!ref.deref() || ref.deref() === target) this.targets.delete(ref);
      }
      disconnect() {
        super.disconnect();
        this.targets.clear();
      }
    };
    Object.assign(window, { [name]: Observed });
  }
  const scheduled = new Set<number>();
  const next = requestAnimationFrame, cancel = cancelAnimationFrame;
  window.requestAnimationFrame = fn => {
    const id = next(now => { scheduled.delete(id); fn(now); });
    scheduled.add(id);
    return id;
  };
  window.cancelAnimationFrame = id => { scheduled.delete(id); cancel(id); };
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  const blobs = new Set<string>();
  URL.createObjectURL = source => {
    const url = create(source);
    blobs.add(url);
    return url;
  };
  URL.revokeObjectURL = url => { blobs.delete(url); revoke(url); };
  const watched = new Map<WeakRef<Node>, string>();
  const probe = {
    watch(node: Node, label: string) { watched.set(new WeakRef(node), label); },
    collect() {
      const observers: Record<string, ObserverStats> = {};
      for (const [name, pool] of Object.entries(pools)) {
        const counts = observers[name] = { alive: 0, observing: 0, targets: 0, detached: 0 };
        for (const ref of pool) {
          const obj = ref.deref();
          if (!obj) { pool.delete(ref); continue; }
          counts.alive++;
          for (const link of obj.targets) {
            const node = link.deref();
            if (!node) obj.targets.delete(link);
            else {
              counts.targets++;
              if (!node.isConnected) counts.detached++;
            }
          }
          if (obj.targets.size) counts.observing++;
        }
      }
      const retired: Record<string, number> = {};
      let detached = 0;
      for (const [ref, label] of watched) {
        const node = ref.deref();
        if (!node) watched.delete(ref);
        else if (!node.isConnected) {
          retired[label] = (retired[label] || 0) + 1;
          detached++;
        }
      }
      // A timer can start another CSS transition while the browser is
      // collecting garbage. Capture the property as well as the count.
      const running = document.getAnimations().filter(a => a.playState === "running").map(animation => {
        const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
        return {
          element: target?.id || target?.classList?.[0] || target?.tagName,
          property: animation instanceof CSSTransition ? animation.transitionProperty
            : animation instanceof CSSAnimation ? animation.animationName : undefined,
          finite: Number.isFinite(animation.effect?.getComputedTiming().endTime),
        };
      });
      const count = (selector: string) => document.querySelectorAll(selector).length;
      return {
        observers, raf: scheduled.size, blobs: blobs.size, detached, retired, watched: watched.size,
        elements: count("*"), frames: count(".view"), shown: count(".view.active"),
        animations: running.length, running,
        surfaces: count("[data-liquid-glass-role]"), mapped: count('[data-liquid-glass-optics="ready"]'),
        quality: document.body.dataset.liquidGlassOpticsQuality || "off",
        filters: count("svg filter"), overlaid: count("dialog:modal,.entry-context-menu,.network-overlay:not([hidden])"),
      };
    },
  };
  window.retirementProbe = probe;
  return probe;
}

async function sample(page: Page, cdp: CDPSession, settle: Experiment["settle"]) {
  await settle(page);
  await page.waitForFunction(() => !document.getAnimations().some(animation =>
    animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime)));
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const dom = await cdp.send("Memory.getDOMCounters");
  const heap = await cdp.send("Runtime.getHeapUsage");
  const { result } = await cdp.send("Runtime.evaluate", {
    expression: "[window,document].map(node => Object.values(getEventListeners(node)).flat().length)",
    includeCommandLineAPI: true, returnByValue: true,
  });
  const counts: unknown = result.value;
  assert.ok(Array.isArray(counts) && counts.length === 2 && counts.every(Number.isInteger));
  const [windowEvents, documentEvents]: number[] = counts;
  return {
    ...await page.evaluate(() => window.retirementProbe.collect()),
    ...dom, windowEvents, documentEvents, workers: page.workers().length,
    heap: heap.usedSize, embedder: heap.embedderHeapUsedSize,
  };
}

const panels = {
  docs: "#docsPanel", corpus: ".corpus-item-card[data-corpus-item-id]", analysis: ".analysis-overview-grid",
  quality: "#qualityPanel", ipa: "#ipaPanel", tags: "#tagManagerZones [data-tag]",
  "morphology-functions": "#morphologyFunctionsPanel", "morphology-tables": "#morphologyTablesPanel",
  settings: "#settingsPanel", manager: "#managerGrid",
};
async function switchDictionary(page: Page, id: string) {
  const card = page.locator('.dictionary-manager-card[data-dictionary-id="' + id + '"]');
  await card.locator('[data-action="activate"]').click();
  await card.locator(".current-dictionary-button").waitFor();
}
async function setSkin(page: Page, skin: string) {
  await page.locator("#skinToggleButton").click();
  await page.locator('[data-skin-option="' + skin + '"]').click();
  await page.locator("#skinPickerMenu").waitFor({ state: "hidden" });
  if (skin === "classic") await expect(page.locator("body")).not.toHaveAttribute("data-ui-skin");
  else await expect(page.locator("body")).toHaveAttribute("data-ui-skin", skin);
}

async function cycle(page: Page, main: string, other: string) {
  const watch = (selector: string) => page.locator(selector).first().evaluate((node, id) => window.retirementProbe.watch(node, id), selector);
  for (const [view, selector] of Object.entries(panels)) {
    await openView(page, view);
    await page.locator(selector).first().waitFor();
    if (view === "tags") await watch(selector);
    if (view === "corpus") await watch(".corpus-item-card[data-corpus-item-id]");
  }
  await switchDictionary(page, other);
  await openView(page, "editor");
  await page.locator("#entryList .empty-state").waitFor();
  await openView(page, "manager");
  await switchDictionary(page, main);
  await openView(page, "editor");
  await page.locator("#editEntryButton").click();
  await watch("#lemmaInput");
  await page.locator("#cancelEditButton").click();
  const overlay = async (selector: string) => {
    const node = page.locator(selector);
    await node.waitFor();
    await page.keyboard.press("Escape");
    await node.waitFor({ state: "hidden" });
  };
  await page.locator("#openLexicalNetworkButton").click();
  await page.locator(".network-svg-node.focus").waitFor();
  await watch(".network-svg-node.focus");
  await overlay("#lexicalNetworkOverlay");
  await page.keyboard.press("Control+Enter");
  await overlay("#quickEntryDialog");
  const card = page.locator("#entryList .entry-card").nth(2);
  await card.click({ button: "right" });
  await watch(".entry-context-menu");
  await overlay(".entry-context-menu");
  await page.setViewportSize({ width: 375, height: 610 });
  await page.locator("#mobileEntryListButton").click();
  await overlay("#entryBrowser");
  await page.locator("#mobileNavButton").click();
  await overlay("#appNav");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator("#editEntryButton").waitFor();
  await page.mouse.move(1, 1);
}

export default async function lifetime({ app, page, go, settle, emit, kind, cycles }: Experiment) {
  const other = await api(app, "POST", "/api/dictionaries", { name: "Lifetime comparison" });
  await api(app, "POST", `/api/dictionaries/${app.dictionaryId}/activate`, {});
  const cdp = await page.context().newCDPSession(page);
  const requests: string[] = [];
  page.on("request", item => {
    const path = new URL(item.url()).pathname;
    if (path.startsWith("/api/")) requests.push(item.method() + " " + path
      .replace(/\/dictionaries\/[^/]+/, "/dictionaries/:id").replace(/\/(entries|entry-relations)\/[^/]+/, "/$1/:entry"));
  });
  async function measure(action: string, run: number) {
    const data = await sample(page, cdp, settle);
    const counts: Record<string, number> = {};
    for (const name of requests) counts[name] = (counts[name] || 0) + 1;
    requests.length = 0;
    await emit({ action, run, ...data, counts });
    return { ...data, counts };
  }
  await page.addInitScript(instrument);
  try {
    await go();
    await measure("initial", 0);
    for (let run = 1; run <= cycles; run++) {
      await setSkin(page, "layered-glass");
      await cycle(page, app.dictionaryId, other.id);
      await measure("layered", run);
      await setSkin(page, "liquid-glass");
      await cycle(page, app.dictionaryId, other.id);
      const sample = await measure("liquid", run);
      assert.equal(sample.counts["POST /api/dictionaries/:id/activate"], 2);
      await setSkin(page, "classic");
      const rest = await measure("rest", run);
      assert.equal(rest.overlaid, 0);
      if (kind === "vue") assert.equal(rest.detached, 0);
      assert.equal(rest.shown, 1);
      assert.equal(rest.workers, 0);
    }
    if (kind === "vue") {
      // Invoke Vue's own teardown from the harness. No application hooks,
      // alternate bundle, or production command to reach the instance.
      await setSkin(page, "liquid-glass");
      await page.locator("#openLexicalNetworkButton").click();
      await page.locator(".network-svg-node.focus").waitFor();
      await measure("before-unmount", 0);
      await page.evaluate(() => {
        for (const id of ["appShell", "entryList", "dictionaryForm"]) {
          window.retirementProbe.watch(document.getElementById(id)!, id);
        }
        document.querySelector<HTMLElement & { __vue_app__: App }>("#conlexicon")!.__vue_app__.unmount();
      });
      await page.keyboard.press("Control+Enter");
      await page.setViewportSize({ width: 375, height: 610 });
      const gone = await measure("unmounted", 0);
      assert.equal(gone.workers, 0);
      assert.equal(gone.animations, 0);
      assert.equal(gone.blobs, 0);
      for (const id of ["appShell", "entryList", "dictionaryForm"]) assert.ok(!gone.retired[id]);
      assert.equal(gone.frames, 0);
      assert.equal(gone.surfaces, 0);
      assert.equal(gone.overlaid, 0);
      assert.deepEqual(gone.counts, {});
    }
  } finally {
    await cdp.detach();
  }
}
