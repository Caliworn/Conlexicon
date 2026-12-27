import { summary } from "./app-test-fixtures.mts";
import type { RootGroupQuery } from "../app/workspace/root-group-query.ts";
import { required } from "./test-assertions.mts";
import test from "node:test";
import assert from "node:assert/strict";
import { EntryLocation } from "../app/components/entry-location.ts";
import { RootExpansion } from "../app/components/root-expansion.ts";

const group = { root: summary({ id: "p" }), rootMatches: false, derivedCount: 520, matchedDerivedCount: 1 };

function snapshot(offset: number) {
  const page = { items: [group], offset, index: offset / 100, status: "success" as const };
  const state = {
    key: "shared", id: 1, dictionaryId: "d", windows: [page], entries: new Map(), metrics: [],
    total: 520, status: "success", visible: new Set<number>(), sort: "lemmaAsc", cursor: "c1",
    search: { text: "", fields: [], fuzzyFields: [] }, filter: null, searchSummary: null,
  } satisfies NonNullable<ReturnType<RootGroupQuery["current"]>>;
  return { state, page };
}

test("a manual switch has no weight until its group has a position in the current query", () => {
  let search = false;
  const cleared: (string | undefined)[] = [];
  const { state, page } = snapshot(300);
  const expansion = RootExpansion.create({
    query: () => ({ current: () => state, dropEntries: id => cleared.push(id) }),
    searching: () => search, windowSize: 100, resetMeasurements() {},
  });
  assert.equal(expansion.expanded(group), false);
  expansion.open("p");
  assert.equal(expansion.expanded(group), true);
  assert.equal(required(expansion.byWindow().get(3))[0].groupIndex, 300);
  state.windows = [];
  assert.equal(expansion.records().length, 1, "an evicted page keeps a known position");
  state.id++;
  assert.equal(expansion.records().length, 0, "a rebuilt query with the same key cannot use it");
  assert.equal(expansion.expanded(group), true);
  expansion.stored({ ...page, index: 1, offset: 100 }, state.key, state.id);
  assert.equal(required(expansion.byWindow().get(1))[0].derivedCount, 520);
  expansion.toggle(group);
  assert.equal(expansion.expanded(group), false);
  assert.deepEqual(cleared, ["p"]);
  search = true;
  assert.equal(expansion.expanded(group), true);
  search = false;
  expansion.setAll(true);
  assert.equal(expansion.canExpand, false);
  expansion.toggle(group);
  assert.equal(expansion.canExpand, true);
  assert.equal(expansion.expanded(group), false);
  expansion.open("p");
  assert.equal(expansion.canExpand, false);
  expansion.setAll(false);
  assert.equal(expansion.canCollapse, false);
  assert.deepEqual(cleared, ["p", "p", undefined]);
});

test("cancel a queued frame, a pending location and a running correction independently", () => {
  const frames = new Map<number, FrameRequestCallback>();
  const marks: string[] = [];
  let serial = 0, roots = false, mounted = false, active = true;
  globalThis.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const step = () => {
    const work = [...frames.values()];
    frames.clear();
    for (const fn of work) fn(0);
  };
  let valid: (() => boolean) | undefined, near = 0;
  const location = EntryLocation.create({
    entries: { locate: id => marks.push(id), abandonLocation: () => marks.push("cancel-entry") },
    groups: {
      current: () => snapshot(0).state,
      locate: (id, opts) => opts.rootId || (opts.near(), ""),
      abandonLocation: () => marks.push("cancel-group"),
    },
    nearestGroup: () => ++near,
    render() {}, cancelSegment() {}, canScroll: () => active, rootMode: () => roots,
    openGroup: id => marks.push("open-" + id), missing: () => marks.push("missing"),
    align(key, current) { marks.push(key); valid = current; return mounted; },
  });
  location.schedule("a");
  location.abandon();
  step();
  assert.deepEqual(marks.splice(0), ["a", "cancel-entry", "cancel-group"]);
  roots = true;
  assert.equal(location.prepare("p").rootId, "p");
  location.schedule("x", { reportMissing: true });
  location.flush();
  assert.equal(near, 1);
  location.abandon();
  location.located("x", "missing");
  location.located("x", "loaded", "other");
  assert.deepEqual(marks.splice(0), ["cancel-entry", "cancel-group"]);
  assert.equal(location.group, "p");
  location.schedule("x", { reportMissing: true });
  location.located("x", "loaded", "q");
  step();
  assert.equal(location.pending, true);
  mounted = true;
  active = false;
  location.flush();
  step();
  assert.equal(location.pending, true);
  active = true;
  location.flush();
  step();
  assert.equal(location.pending, false);
  assert.equal(location.group, "q");
  assert.equal(marks.at(-1), "derived:q:x");
  assert.equal(required(valid)(), true);
  location.abandon();
  assert.equal(required(valid)(), false);
  location.schedule("y", { reportMissing: true });
  location.located("y", "missing");
  step();
  assert.equal(marks.at(-1), "missing");
  assert.equal(location.pending, false);
});
