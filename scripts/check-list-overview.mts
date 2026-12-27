import { required } from "./test-assertions.mts";
import type { EntryOverview } from "../lib/api-contract.mts";
// Exercise the real read owner, segment projection and navigator lifecycle
// independently of the SQLite/HTTP contract checked by check-entry-overview.
import assert from "node:assert/strict";
import test from "node:test";
import { element } from "./app-test-fixtures.mts";
import { QUALITY_SOURCE, type EntryListQuery } from "../app/workspace/entry-query-api.ts";
import { createListOverview, type ListOverview } from "../app/workspace/list-overview.ts";
import { ListSegments } from "../app/components/list-segments.ts";
import { setCurrentLanguage } from "../app/core/i18n.ts";
import { createListNavigator } from "../lib/list-navigator.mts";
const settle = () => new Promise(setImmediate);

type Query = EntryListQuery & { dictionaryId: string };
const query: Query = {
  dictionaryId: "one", sort: "lemmaAsc", search: { text: "an", fields: ["lemma"], fuzzyFields: [] }, filter: null,
};
const records: EntryOverview = {
  grain: "", sort: "lemmaAsc", total: 4, buckets: [{ start: 0, count: 2, key: "a" }, { start: 2, count: 2, key: "b" }],
};

test("a rebuilt query cannot reuse a late overview or revive a cancelled hover", async () => {
  const calls: (PromiseWithResolvers<ListOverview> & { signal: AbortSignal })[] = [];
  let updates = 0;
  const overview = createListOverview(() => updates++, (_value, _root, signal) => {
    const read = Promise.withResolvers<ListOverview>();
    calls.push({ signal, ...read });
    return read.promise;
  });
  const result: ListOverview = { root: false, data: records };
  overview.hover({ ...query, filter: { resultSource: QUALITY_SOURCE, category: "all", value: "", scope: "" } }, false);
  assert.equal(calls.length, 0);
  overview.hover(query, false);
  overview.hover(query, false);
  overview.retain(query, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal.aborted, false);
  const replacement = { ...query };
  overview.retain(replacement, false);
  assert.equal(calls[0].signal.aborted, true);
  overview.hover(replacement, false);
  calls[1].resolve(result);
  await settle();
  calls[0].resolve({ root: false, data: { ...records, buckets: [], total: 0 } });
  await settle();
  assert.equal(overview.get(replacement, false), result);
  assert.equal(overview.get(query, false), null);
  assert.equal(overview.get(replacement, true), null);
  assert.equal(updates, 1);
  overview.hover(replacement, true);
  overview.reset();
  calls[2].reject(new Error("late"));
  await settle();
  assert.equal(updates, 1);
  assert.equal(overview.get(replacement, true), null);
});

test("only a new hover recovers an invalid overview, and the request has the captured search and no cursor", async t => {
  const requests: URL[] = [];
  const failures = t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(new URL(url, "http://localhost"));
    return Response.json(requests.length === 1 ? { ...records, total: 5 } : records);
  });
  let updates = 0;
  const overview = createListOverview(() => updates++);
  const current = structuredClone(query);
  overview.hover(current, false);
  current.search.text = "other";
  await settle();
  assert.equal(requests[0].pathname, "/api/dictionaries/one/entry-overview");
  assert.equal(requests[0].searchParams.get("q"), "an");
  assert.equal(requests[0].searchParams.has("windowCursor"), false);
  assert.ok(requests[0].searchParams.get("tz"));
  assert.equal(failures.mock.callCount(), 1);
  assert.equal(updates, 0);
  overview.retain(current, false);
  assert.equal(overview.get(current, false), null);
  assert.equal(requests.length, 1);
  overview.hover(query, false);
  await settle();
  overview.hover(query, false);
  assert.equal(requests.length, 2);
  assert.deepEqual(overview.get(query, false), { root: false, data: records });
  assert.equal(updates, 1);
});

test("expanding a group changes weighted positions, not group counts or targets, and locale labels stay fresh", () => {
  const project = ListSegments.create();
  const data = { ...records, buckets: records.buckets.map(bucket => ({
    ...bucket, derivedGroupCount: 1, derivedCount: 520, matchedGroupCount: 0, matchedGroupDerivedCount: 0,
  })) };
  const result: ListOverview = { root: true, data };
  const folded = { expandAll: false, search: false };
  const plain = required(project(result, 100, folded, []));
  assert.equal(project(result, 100, folded, []), plain);
  assert.equal(plain.buckets[1].start, 200);
  const open = required(project(result, 100, folded, [{ groupIndex: 1, derivedCount: 520 }]));
  assert.ok(open.buckets[1].start > 200);
  assert.equal(open.buckets[1].start, open.buckets[0].count);
  assert.equal(open.buckets[1].items, 2);
  assert.equal(open.buckets[1].target, 2);
  assert.equal(project(null, 100, folded, []), null);
  const dates: ListOverview = { root: false, data: { sort: "createdAsc", grain: "month", buckets: [
    { start: 0, count: 3, key: "2020-12" }, { start: 3, count: 1, key: "none" },
  ], total: 4 } };
  setCurrentLanguage("zh");
  assert.equal(required(project(dates, 100, folded, [])).buckets[0].full, "2020 年 12 月");
  setCurrentLanguage("en");
  assert.deepEqual(required(project(dates, 100, folded, [])).buckets.map(row => row.full), ["Dec 2020", "No date"]);
  setCurrentLanguage("zh");
});

test("disposing a live navigator removes the rail and its scroll events and cancels scheduled frames", t => {
  const pending = new Map<number, FrameRequestCallback>();
  class Element extends EventTarget {
    children: Element[] = [];
    removed = false;
    ownerDocument = { createElement: (): Element => new Element() };
    style = { removeProperty() {} };
    classList = { toggle() {}, remove() {}, add() {} };
    clientHeight = 200;
    scrollTop = 0;
    scrollHeight = 1000;
    setPointerCapture() {}
    contains(item: unknown) { return item === this; }
    getBoundingClientRect() { return { top: 0 }; }
    setAttribute() {}
    append(...elements: Element[]) { this.children.push(...elements); }
    remove() { this.removed = true; }
  }
  const frame = new Element();
  const list = new Element();
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  t.after(() => {
    for (const name of ["requestAnimationFrame", "cancelAnimationFrame"]) {
      if (previous[name]) Object.defineProperty(globalThis, name, previous[name]);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  let id = 0;
  globalThis.requestAnimationFrame = fn => { pending.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = key => pending.delete(key);
  let reads = 0;
  const holds: boolean[] = [], renders: boolean[] = [];
  const nav = createListNavigator({
    frame: element(frame), list: element(list),
    jumpToSegment() {}, formatCount: String, formatPosition: String,
    requestOverview: () => reads++,
    getLayout: () => ({ rows: [{ start: 0, count: 100 }], offsets: [0, 1000], total: 100 }),
    setLoadsHeld: held => holds.push(held),
    renderWindow: () => renders.push(nav.dragging),
  });
  nav.setActive(true);
  frame.children[0].dispatchEvent(new Event("pointerenter"));
  assert.equal(reads, 1);
  assert.equal(pending.size, 1);
  const press = () => frame.children[0].dispatchEvent(Object.assign(new Event("pointerdown"), {
    button: 0, clientY: 100, pointerId: 1,
  }));
  assert.equal(nav.dragging, false);
  press();
  assert.equal(nav.dragging, true);
  frame.children[0].dispatchEvent(new Event("pointercancel"));
  assert.equal(nav.dragging, false);
  assert.deepEqual(holds, [true, false]);
  assert.deepEqual(renders, [true, false], "apply the pending move before checking neighbours");
  press();
  assert.equal(nav.dragging, true);
  nav.dispose();
  assert.equal(nav.dragging, false);
  assert.deepEqual(holds, [true, false, true, false]);
  assert.deepEqual(renders, [true, false], "disposal cannot start another read");
  assert.equal(pending.size, 0);
  assert.equal(frame.children.length, 3);
  assert.ok(frame.children.every(node => node.removed));
  list.dispatchEvent(new Event("scroll"));
  frame.children[0].dispatchEvent(new Event("pointerenter"));
  nav.update();
  assert.equal(reads, 1);
  assert.equal(pending.size, 0);
});
