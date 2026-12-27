import { required, record as jsonObject } from "../test-assertions.mts";
import { isPlainRecord } from "../../lib/plain-record.mts";
import type { Page } from "@playwright/test";
import type { Experiment } from "./context.mts";
// Compare the user-visible request intervals. No mocked responses, timers,
// throttling or network interception here. A lone intent followed by a
// second shortcut or navigation must not post the same snapshot twice.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { expect } from "@playwright/test";
import { getEntry, openView, putSettings } from "../../e2e/support/app.ts";

interface RequestSample {
  verb: string;
  query?: string | null;
  offset?: number;
  id?: string;
  comparableInput: string | null;
  start: number;
  status?: number;
  notified?: number;
  sent?: number;
  end?: number;
  failure?: string;
}

declare global {
  interface Window {
    intents: { event: string; time: number; delta: number }[];
    targetSave: { action: string; value: string };
    destinationAt: number;
  }
}

async function network(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const requests = new Map<string, RequestSample>();
  let origin = 0;
  const ms = (time: number) => Math.round((time - origin) * 10000) / 10;
  cdp.on("Network.requestWillBeSent", ({ requestId, timestamp, request }) => {
    const { pathname, searchParams } = new URL(request.url);
    const verb = request.method;
    const search = verb === "GET" && /\/entries$/.test(pathname) && searchParams.has("q");
    if (!search && !(verb === "PUT" && /\/entries\/[^/]+$/.test(pathname))) return;
    if (!origin) origin = timestamp;
    const params = search ? { query: searchParams.get("q"), offset: Number(searchParams.get("windowOffset")) }
      : { id: pathname.split("/").at(-1) };
    // A compact fingerprint allows a paired run to check it submitted
    // the same search options and the same complete draft on both builds.
    // Full edits assign updatedAt on each submit. Ignore just that
    // timestamp in this comparison. Keep entity IDs and all array order.
    let input: string | undefined;
    if (search) input = searchParams.toString();
    else if (request.postData) {
      const { updatedAt, ...fields } = jsonObject(JSON.parse(request.postData));
      input = JSON.stringify(fields, (_, value: unknown) => isPlainRecord(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
    }
    requests.set(requestId, { verb, ...params, start: ms(timestamp),
      comparableInput: input === undefined ? null : createHash("sha256").update(input).digest("hex") });
  });
  cdp.on("Network.responseReceived", ({ requestId, timestamp, response }) => {
    const item = requests.get(requestId);
    if (!item) return;
    item.status = response.status;
    item.notified = ms(timestamp);
    const { timing } = response;
    if (timing && timing.sendStart >= 0) item.sent = ms(timing.requestTime + timing.sendStart / 1000);
  });
  cdp.on("Network.loadingFinished", ({ requestId, timestamp }) => {
    const item = requests.get(requestId);
    if (item) item.end = ms(timestamp);
  });
  cdp.on("Network.loadingFailed", ({ requestId, timestamp, errorText }) => {
    const item = requests.get(requestId);
    if (item) Object.assign(item, { end: ms(timestamp), failure: errorText });
  });
  return {
    reset() { requests.clear(); origin = 0; },
    read() { return [...requests.values()]; },
    dispose() { return cdp.detach(); },
  };
}

async function position(page: Page) {
  return page.locator("#entryList").evaluate(node => {
    const top = node.getBoundingClientRect().top;
    const card = [...node.querySelectorAll<HTMLElement>(".entry-card")].find(row => row.getBoundingClientRect().bottom > top + 1);
    return {
      top: node.scrollTop, page: window.scrollY, id: card?.dataset.entryId,
      offset: card ? Math.round(card.getBoundingClientRect().top - top) : null,
      selected: node.querySelector<HTMLElement>(".entry-card.active")?.dataset.entryId,
    };
  });
}

export default async function writes({ page, app, go, settle, emit }: Experiment) {
  await putSettings(app, { fullEditPageSwitchAction: "save" });
  await page.addInitScript(() => {
    window.intents = [];
    function record(event: string) {
      const first = window.intents[0];
      const time = performance.now();
      window.intents.push({ event, time, delta: Math.round(time - (first?.time ?? time)) });
      if (first || event !== "save") return;
      // The first paint opportunity for the chosen destination. Read only
      // DOM state, never Vue internals, and do not force a layout per frame.
      const sample = () => {
        const { action, value } = window.targetSave;
        const ready = action === "leave"
          ? document.querySelector("#docsView.active")
          : document.querySelector<HTMLElement>("#entryForm")!.hidden
            && document.querySelector("#displayEntryNotes")?.textContent === value;
        if (ready) window.destinationAt = performance.now();
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }
    document.addEventListener("keydown", event => {
      if (event.ctrlKey && event.key.toLowerCase() === "s") record("save");
    }, true);
    document.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest('.tool-button[data-view="docs"]')) record("docs");
    }, true);
  });
  const net = await network(page);
  try {
    for (const busy of [false, true]) {
      for (const action of ["double", "leave"]) {
        await go();
        await settle(page);
        const row = page.locator("#entryList .entry-card").nth(5);
        const id = required(await row.getAttribute("data-entry-id"));
        const stored = await getEntry(app, id);
        await row.click();
        await expect(page.locator("#displayLemma")).toHaveText(stored.lemma);
        await page.locator("#editEntryButton").click();
        const field = page.locator("#notesInput");
        const value = "Measured " + action + " " + (busy ? "during search" : "at rest") + " · ã";
        await field.fill(value);
        await page.locator("#entryList").evaluate(node => { node.scrollTop = 260; });
        await settle(page);
        const before = await position(page);
        assert.equal(before.selected, id);
        const target = required(await page.locator('.tool-button[data-view="docs"]').boundingBox());
        await page.evaluate(target => {
          performance.clearResourceTimings();
          window.targetSave = target;
        }, { action, value });
        net.reset();
        if (busy) {
          const started = page.waitForRequest(item => {
            const url = new URL(item.url());
            return item.method() === "GET" && url.pathname.endsWith("/entries") && url.searchParams.get("q") === "a";
          });
          await page.locator("#searchInput").fill("a");
          await field.focus();
          await started;
        }
        await page.keyboard.press("Control+s");
        if (action === "double") await page.keyboard.press("Control+s");
        else await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
        await page.waitForFunction(() => window.destinationAt !== undefined, null, { timeout: 15000 });
        const frame = await page.evaluate(id => {
          const start = window.intents[0].time;
          const path = "/entries/" + id;
          const save = performance.getEntriesByType("resource").find((row): row is PerformanceResourceTiming =>
            row instanceof PerformanceResourceTiming && row.startTime >= start
            && row.initiatorType === "fetch" && new URL(row.name).pathname.endsWith(path));
          if (!save) throw new Error("Missing resource timing for entry save");
          return {
            destinationMs: Math.round(window.destinationAt - start),
            dispatchMs: Math.round(save.startTime - start),
            transportMs: Math.round(save.responseEnd - save.startTime),
            afterResponseMs: Math.round(window.destinationAt - save.responseEnd),
          };
        }, id);
        if (action === "leave") {
          await page.locator("#docsView").waitFor();
          await openView(page, "editor");
        }
        await expect(page.locator("#displayEntryNotes")).toHaveText(value, { timeout: 15000 });
        await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false", { timeout: 15000 });
        await settle(page);
        const intents = await page.evaluate(() => window.intents.map(({ event, delta }) => ({ event, delta })));
        const after = await position(page);
        const receipt = await getEntry(app, id);
        const previous: Record<string, unknown> = { ...stored };
        const saved: Record<string, unknown> = { ...receipt };
        const otherChanges = Object.keys({ ...previous, ...saved }).filter(key =>
          !["notes", "updatedAt"].includes(key) && !isDeepStrictEqual(previous[key], saved[key]));
        const requests = net.read();
        const updates = requests.filter(r => r.verb === "PUT");
        const put = updates[0];
        const query = requests.find(r => r.verb === "GET");
        // Use the send time of both requests when available. An interrupted
        // or already completed search is reported, not counted as coverage.
        const overlapMs = busy && query?.status === 200 && put?.status === 200 &&
          query.sent !== undefined && put.sent !== undefined && query.end !== undefined && put.end !== undefined &&
          query.sent <= put.sent && put.sent < query.end && query.sent < put.end
          ? Math.round(Math.min(query.end, put.end) - put.sent) : null;
        emit({
          action, busy, ms: put?.end !== undefined ? Math.round(put.end - put.start) : null,
          overlap: overlapMs !== null, overlapMs: overlapMs ?? 0,
          ...frame, requests, intents, before, after, otherChanges, written: updates.length, verified: receipt.notes === value,
          expectedId: id, selected: after.selected === id, newVersion: stored.updatedAt !== receipt.updatedAt,
        });
        assert.deepEqual(intents.map(item => item.event), ["save", action === "double" ? "save" : "docs"]);
        assert.equal(updates.length, 1);
        assert.equal(put.id, id);
        assert.equal(put.status, 200);
        for (const stale of requests.filter(item => item.status === 409)) {
          assert.ok(busy && stale.verb === "GET" && stale.offset !== undefined && stale.offset > 0);
          assert.ok(query);
          assert.ok(requests.some(item => item.start > query.start && item.verb === "GET"
            && item.status === 200 && item.offset === 0 && item.query === query.query), "Missing fresh search after commit");
        }
        assert.notEqual(stored.updatedAt, receipt.updatedAt);
        assert.equal(receipt.notes, value);
        assert.deepEqual(otherChanges, [], "Saving notes changed another field");
        await expect(page.locator("#displayLemma")).toHaveText(stored.lemma);
        if (busy) {
          await page.locator("#searchInput").fill("");
          await page.locator("#entryListStatus").waitFor({ state: "hidden" });
          await settle(page);
        }
        await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", id);
      }
    }
  } finally {
    await net.dispose();
  }
}
