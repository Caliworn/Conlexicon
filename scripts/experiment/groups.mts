import { required } from "../test-assertions.mts";
import type { Page } from "@playwright/test";
import type { Experiment } from "./context.mts";
// Use the two boundary cases from entry-list.spec.ts. No unrelated
// entries before the four 300-root letter segments in either checkout.
import { expect } from "@playwright/test";
import { api } from "../../e2e/support/app.ts";

declare global {
  interface Window { started: number }
}

const roots = Array.from("bcde").flatMap(letter => Array.from({ length: 300 }, (_, n) => {
  const lemma = letter + String(n).padStart(3, "0");
  return { id: "r-" + lemma, lemma };
}));
function derivation(lemma: string, ...from: string[]) {
  return { id: "x-" + lemma, lemma, etymology: { sources: from.map(text => ({ entryId: "r-" + text, text })) } };
}

async function sample(page: Page, selector: string) {
  const card = page.locator(selector).first();
  await expect(card).toBeInViewport({ timeout: 15000 });
  const firstMs = await page.evaluate(() => performance.now() - window.started);
  await page.waitForLoadState("networkidle");
  // A segment can make up to eight frame-by-frame corrections.
  await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) await new Promise<number>(resolve => requestAnimationFrame(resolve));
  });
  const geometry = await card.evaluate(node => {
    const list = node.closest("#entryList")!;
    const box = list.getBoundingClientRect();
    const nodes = [...list.querySelectorAll<HTMLElement>("[data-entry-id]")];
    const visible = nodes.filter(item => {
      const row = item.getBoundingClientRect();
      return row.top < box.bottom && row.bottom > box.top;
    });
    const offset = node.getBoundingClientRect().top - box.top;
    return {
      mounted: nodes.length, visible: visible.length, nodes: list.querySelectorAll("*").length,
      scrollTop: list.scrollTop, offset: Math.round(offset), height: list.scrollHeight, viewport: list.clientHeight,
      firstId: visible[0]?.dataset.entryId, activeId: list.querySelector<HTMLElement>(".entry-card.active")?.dataset.entryId,
      inset: parseFloat(getComputedStyle(list).getPropertyValue("--edge-fade-size")),
    };
  });
  await expect(card).toBeInViewport();
  return { ...geometry, ms: Math.round(firstMs) };
}

export default async function groups({ page, app, go, settle, emit }: Experiment) {
  const list = page.locator("#entryList");
  const reads: { path: string; offset: number }[] = [];
  page.on("request", item => {
    const url = new URL(item.url());
    if (item.method() !== "GET" || !url.pathname.includes("/root-groups")) return;
    reads.push({
      path: url.pathname.split("/").slice(4).join("/"), offset: Number(url.searchParams.get("windowOffset")),
    });
  });
  async function prepare(entries: ReturnType<typeof derivation>[], lemma: string) {
    await api(app, "POST", "/api/import?overwrite=true", {
      id: app.dictionaryId, name: "Letters", entries: [...roots, ...entries],
    });
    await go();
    await expect(page.locator("#displayLemma")).toHaveText("b000");
    const search = page.locator("#searchInput");
    await search.fill(lemma);
    await list.locator('[data-entry-id="x-' + lemma + '"]').click();
    await expect(page.locator("#displayLemma")).toHaveText(lemma);
    await search.fill("");
    await expect(list.locator('[data-entry-id="r-b000"]')).toBeVisible();
    await page.locator("#rootModeToggleButton").click();
    await expect(list.locator(".root-entry-group").first()).toBeVisible();
    await settle(page);
  }
  async function start() {
    reads.length = 0;
    await page.evaluate(() => { window.started = performance.now(); });
  }
  for (const [parent, next] of [["b010", "c"], ["c010", "d"]]) {
    const entries = Array.from({ length: 520 }, (_, i) => derivation("x" + String(i).padStart(3, "0"), parent));
    await prepare(entries, "x300");
    const before = await list.evaluate(node => node.scrollHeight);
    await start();
    await page.locator("#focusEntryListButton").click();
    const geometry = await sample(page, '#entryList .derived-entry-row[data-entry-id="x-x300"]');
    expect(geometry.height).toBeGreaterThan(before);
    emit({ action: "expand", roots: roots.length, parent, derived: entries.length, before, ...geometry, reads });
    await page.locator(".list-navigator").hover();
    const tick = page.locator(".list-navigator-label", { hasText: new RegExp("^" + next + "$", "i") });
    await expect(tick).toBeVisible();
    const box = required(await tick.boundingBox());
    await start();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const target = "r-" + next + "000";
    const landing = await sample(page, '#entryList [data-entry-id="' + target + '"]');
    emit({ action: "jump", parent, target, tickY: Math.round(box.y), ...landing, reads });
  }

  for (const [edge, nearest] of [[0, "b010"], [1, "e290"]] as const) {
    await prepare([derivation("shared", "b010", "e290")], "shared");
    await list.evaluate((node, share) => { node.scrollTop = node.scrollHeight * share; }, edge);
    await expect(list.locator('[data-entry-id="r-' + (edge ? "e299" : "b000") + '"]')).toBeInViewport();
    await settle(page);
    await start();
    await page.locator("#focusEntryListButton").click();
    const target = '#entryList .root-derived-list[data-root-id="r-' + nearest + '"] [data-entry-id="x-shared"]';
    const landing = await sample(page, target);
    await expect(list.locator('.derived-entry-row[data-entry-id="x-shared"]')).toHaveCount(1);
    emit({ action: "nearest", parent: nearest, ...landing, reads });
  }
}
