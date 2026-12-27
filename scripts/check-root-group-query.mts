import { required } from "./test-assertions.mts";
// Root mode's query as the browser runs it, with every response held back so
// that a check decides what arrives when.
import assert from "node:assert/strict";
import { heldRead, summary, workspace } from "./app-test-fixtures.mts";
import type * as api from "../app/workspace/root-group-query-api.ts";
import { createListCache } from "../app/workspace/list-cache.ts";
import { createDictionaries } from "../app/workspace/dictionaries.ts";
import { createEntryConditions } from "../app/workspace/entry-conditions.ts";
import { createRootGroupQuery } from "../app/workspace/root-group-query.ts";

const SIZE = 100;
const root = (index: number, name = "root") => `${name}-${index}`;
const staleCursor = () => Object.assign(new Error("Query cursor is stale"), { code: "query_cursor_stale" });
// Lets every settled promise run its handlers.
const settle = () => new Promise(setImmediate);

// What the server answers for the window at `offset`. Later windows have no metrics.
function answer({ total = 1000, offset = 0, cursor = "c1", name, metrics = offset === 0 }: {
  total?: number; offset?: number; cursor?: string; name?: string; metrics?: boolean;
} = {}): api.RootGroupResults {
  const count = (start: number) => Math.max(0, Math.min(SIZE, total - start));
  return {
    items: Array.from({ length: count(offset) }, (_, index) => ({
      root: summary({ id: root(offset + index, name) }), derivedCount: 2, matchedDerivedCount: 0, rootMatches: true,
    })),
    total, cursor, searchSummary: null,
    metrics: metrics ? Array.from({ length: Math.ceil(total / SIZE) }, (_, index) => ({
      groupCount: count(index * SIZE), derivedCount: 2 * count(index * SIZE), derivedGroupCount: count(index * SIZE),
      matchedGroupCount: 0, matchedGroupDerivedCount: 0,
    })) : [],
  };
}

function found(index: number, options?: Parameters<typeof answer>[0]) {
  const windowIndex = Math.floor(index / SIZE);
  const windowOffset = windowIndex * SIZE;
  return {
    ...answer({ offset: windowOffset, metrics: true, ...options }),
    location: { found: true as const, rootId: root(index), groupIndex: index, windowIndex, windowOffset },
  };
}

function setup() {
  const { send: readRootGroupWindow, calls: windows } = heldRead<typeof api.readRootGroupWindow>();
  const { send: readRootGroupLocation, calls: locations } = heldRead<typeof api.readRootGroupLocation>();
  const { send: readRootGroupEntries, calls: entries } = heldRead<typeof api.readRootGroupEntries>();
  const events: string[] = [];
  const stored: [number, number, string, number][] = [];
  const state = { active: "d", kept: "", resumeOnExpiry: true };
  const dictionary = () => data.get(state.active) ?? null;
  const conditions = createEntryConditions(dictionary);
  const pages = createListCache();
  const query = createRootGroupQuery({
    dictionary,
    keep: (rootId) => rootId === state.kept,
    started: () => events.push("started"),
    stored: (window, key, id) => stored.push([window.index, window.items.length, key, id]),
    arrived: (first) => events.push(first ? "first" : "window"),
    entriesArrived: () => events.push("entries"),
    failed: () => events.push("failed"),
    located: (...outcome) => events.push(outcome.filter(Boolean).join(" ")),
    expired() {
      events.push("expired");
      if (state.resumeOnExpiry) query.start();
    },
  }, conditions, pages, {
    readRootGroupWindow, readRootGroupLocation, readRootGroupEntries,
  });
  const data = createDictionaries({
    activeId: () => state.active,
    lists: [query, pages],
    entryReads: { invalidateDetails() {}, invalidateRelations() {}, cacheDetail() {} },
    resetEntries() {}, resetTags() {}, resetRoots: query.reset, resumeEntries: query.start,
    loadedTagUsageRows: () => null, setTagUsageRows() {}, renderCounts() {},
  }, () => new Promise(() => {}));
  function adopt(dictionaryId: string, updatedAt = "v1") {
    data.adopt(workspace({ id: dictionaryId, name: dictionaryId, createdAt: "v1", updatedAt }));
  }
  adopt("d");
  // The event names since the last call.
  const seen = () => events.splice(0);
  async function open(options?: Parameters<typeof answer>[0]) {
    query.start();
    await settle();
    required(windows.at(-1)).resolve(answer(options));
    await settle();
    seen();
  }
  const show = (visible: number[], { load = true, open: openRoots = [] }: { load?: boolean; open?: string[] } = {}) => query.show(new Set(visible), { load, open: openRoots });
  // Brings these windows into view and answers what that asks for.
  async function visit(...visible: number[]) {
    const sent = windows.length;
    show(visible);
    await settle();
    for (const request of windows.slice(sent)) request.resolve(answer({ offset: request.args[2].offset }));
    await settle();
  }
  const statuses = () => required(query.current()).windows.map((window) => window.status);
  const loaded = () => statuses().flatMap((status, index) => (status === "success" ? [index] : []));
  const locate = (entryId: string, rootId?: string, near = 0) => query.locate(entryId, { rootId, near: () => near });
  const entriesOf = (index: number) => required(query.current()).entries.get(root(index));
  return {
    state, conditions, query, data, adopt, pages, windows, locations, entries, stored,
    seen, open, show, visit, statuses, loaded, locate, entriesOf,
  };
}

// A request takes the conditions its query started with, and its answer belongs to them.
async function checkOrder() {
  const { conditions, query, windows, entries, seen, show, entriesOf } = setup();
  assert.equal(query.current(), null);
  query.start();
  query.start();
  await settle();
  assert.equal(windows.length, 1, "asking again for the same results starts nothing");
  for (const text of ["a", "ab", "abc"]) {
    conditions.setText(text);
    assert.equal(query.current(), null, "a typed search is not the query on its way");
    query.start();
  }
  conditions.setText("zzzz");
  windows[0].resolve(answer({ name: "plain" }));
  await settle();
  assert.equal(windows.length, 2, "one search is sent at a time, and those in between never");
  assert.equal(windows[1].args[1].search.text, "abc");
  assert.deepEqual(seen(), ["started", "started", "started", "started"], "a replaced query reports nothing");
  windows[1].resolve(answer({ name: "abc", total: 3 }));
  await settle();
  assert.equal(query.current(), null, "the results are not those of the text typed since");

  // Changed back before the next query started, they count.
  conditions.setText("abc");
  query.start();
  assert.equal(required(query.current()).status, "success");
  assert.equal(required(query.current()).windows[0].items[0].root.id, "abc-0");
  show([0], { open: ["abc-0"] });
  await settle();
  assert.equal(entries[0].args[1].search.text, "abc");
  conditions.setText("abcd");
  show([0], { open: ["abc-1"] });
  entries[0].resolve([{ ...summary({ id: "derived" }), rootGroupMatch: false }]);
  await settle();
  assert.equal(entries.length, 1, "the old rows start no reads for the new conditions");
  conditions.setText("abc");
  assert.equal(required(required(query.current()).entries.get("abc-0")).status, "success", "nor does a group stay loading");

  conditions.setText("zzzz");
  query.start();
  await settle();
  assert.equal(windows[2].args[1].search.text, "zzzz", "no answer was stored under another search");
  windows[2].resolve(answer({ total: 0 }));
  await settle();
  conditions.setText("abc");
  query.start();
  await settle();
  assert.equal(windows.length, 3, "the late answer was kept for its own search");
  assert.equal(required(query.current()).windows[0].items[0].root.id, "abc-0");
  assert.equal(entriesOf(0), undefined, "a new query knows no entries yet");
}

async function checkWhileSaving() {
  const { query, windows, open } = setup();
  await open();
  query.show(new Set([3]), { load: true, prefetch: false, open: [] });
  await settle();
  const offsets = () => windows.slice(1).map(item => item.args[2].offset);
  assert.deepEqual(offsets(), [SIZE * 3], "only the visible window during a write");
  query.show(new Set([3]), { load: true, open: [] });
  await settle();
  assert.deepEqual(offsets(), [SIZE * 3, SIZE * 2, SIZE * 4], "resume prefetch after a refused write");
}

async function checkWindows() {
  const { state, query, windows, entries, stored, seen, open, show, visit, statuses, loaded, entriesOf } = setup();
  await open({ total: 1050 });
  assert.equal(statuses().length, 11);
  assert.equal(required(query.current()).metrics[10].groupCount, 50);
  assert.deepEqual(windows[0].args[2], { cursor: "", offset: 0 });
  show([4], { load: false, open: [root(400)] });
  await settle();
  assert.deepEqual([windows.length, entries.length], [1, 0], "a drag only notes what is in view");
  show([4]);
  show([4]);
  await settle();
  // In view first, then the neighbours, each once.
  assert.deepEqual(windows.slice(1).map(({ args }) => args[2].offset), [400, 300, 500]);
  assert.ok(windows.slice(1).every(({ args }) => args[2].cursor === "c1"));
  for (const request of windows.slice(1)) request.resolve(answer({ total: 1050, offset: request.args[2].offset }));
  await settle();
  assert.deepEqual(seen(), ["window", "window", "window"]);
  assert.equal(required(query.current()).metrics.length, 11, "a later window does not take the metrics away");
  assert.deepEqual(stored.map(([index, count]) => [index, count]), [[0, 100], [4, 100], [3, 100], [5, 100]]);
  assert.ok(stored.every(([, , key]) => key === required(query.current()).key));
  assert.ok(stored.every(([, , , id]) => id === required(query.current()).id));

  // The farthest windows go with their entries, but not the kept group's.
  show([4], { open: [root(400), root(3)] });
  await settle();
  entries[0].resolve([{ ...summary({ id: "x" }), rootGroupMatch: false }]);
  entries[1].resolve([{ ...summary({ id: "y" }), rootGroupMatch: false }]);
  await settle();
  state.kept = root(3);
  show([8]);
  await settle();
  for (const request of windows.slice(4)) request.resolve(answer({ total: 1050, offset: request.args[2].offset }));
  await settle();
  assert.deepEqual(loaded(), [0, 5, 7, 8, 9]);
  assert.equal(statuses()[4], "evicted");
  assert.equal(entriesOf(400), undefined);
  assert.equal(required(entriesOf(3)).items[0].id, "y");
  assert.deepEqual(required(query.current()).windows[4].items, []);

  // An evicted window is only read again when it is in view itself.
  const before = windows.length;
  show([5]);
  await settle();
  assert.deepEqual(windows.slice(before).map(({ args }) => args[2].offset), [600]);
  await visit(4);
  assert.equal(statuses()[4], "success");
}

// The entries of an open group are read once, whatever the view draws, and a
// closed group forgets them.
async function checkEntries() {
  const { query, entries, seen, open, show, entriesOf } = setup();
  await open();
  const view = (...indexes: number[]) => show([0], { open: indexes.map((index) => root(index)) });
  view(1, 2);
  view(1, 2);
  await settle();
  assert.deepEqual(entries.map(({ args }) => args[2]), [root(1), root(2)]);
  assert.equal(required(entriesOf(1)).status, "loading");

  // Closed before the answer: it changes nothing. Opened again, it is shared.
  query.dropEntries(root(1));
  entries[0].resolve([{ ...summary({ id: "x" }), rootGroupMatch: false }]);
  await settle();
  assert.equal(entriesOf(1), undefined);
  assert.deepEqual(seen(), []);
  view(1);
  await settle();
  assert.deepEqual([entries.length, required(entriesOf(1)).items[0].id], [2, "x"], "the answer was kept");
  query.dropEntries(root(2));
  view(1, 2);
  await settle();
  assert.equal(entries.length, 2, "opened again, the group waits for the same request");
  entries[1].resolve([{ ...summary({ id: "y" }), rootGroupMatch: false }]);
  await settle();
  assert.equal(required(entriesOf(2)).items[0].id, "y");
  assert.deepEqual(seen(), ["entries", "entries"], "one report for each, not for the request that was dropped");

  // A failure stays until the group is opened anew.
  view(3);
  await settle();
  entries[2].reject(new Error("expected failure"));
  await settle();
  view(3);
  await settle();
  assert.deepEqual([entries.length, required(entriesOf(3)).status], [3, "error"]);
  query.dropEntries(root(3));
  view(3);
  await settle();
  assert.equal(entries.length, 4);
  query.dropEntries();
  entries[3].reject(new Error("must not be reported"));
  await settle();
  assert.equal(required(query.current()).entries.size, 0);
  assert.deepEqual(seen(), ["entries"]);
}

async function checkFailure() {
  const { conditions, query, windows, locations, seen, open, show, locate } = setup();
  query.start();
  await settle();
  windows[0].reject(new Error("expected failure"));
  await settle();
  assert.deepEqual(seen(), ["started", "failed"]);
  query.start();
  await settle();
  assert.equal(windows.length, 1, "a failed query is not repeated by itself");
  // Another search works, and coming back asks again.
  conditions.setText("a");
  await open();
  conditions.setText("");
  await open();
  assert.deepEqual([windows.length, required(query.current()).status], [3, "success"]);

  // Two windows of a query fail together, a third still arrives. One failure is
  // enough, and an entry found afterwards has no window to go to.
  locate("derived", root(600));
  show([4]);
  await settle();
  windows[3].reject(new Error("expected failure"));
  windows[4].reject(new Error("must not be reported"));
  windows[5].resolve(answer({ offset: 500 }));
  await settle();
  locations[0].resolve(found(600));
  await settle();
  assert.deepEqual(seen(), ["failed"]);
  assert.deepEqual([required(query.current()).status, required(query.current()).windows], ["error", []]);

  // The failure of a replaced query is nobody's business.
  conditions.setText("b");
  query.start();
  await settle();
  conditions.setText("c");
  query.start();
  required(windows.at(-1)).reject(new Error("must not be reported"));
  await settle();
  assert.equal(required(query.current()).status, "loading");
  assert.deepEqual(seen(), ["started", "started"]);
}

async function checkExpiry() {
  const { state, query, windows, locations, entries, seen, open, show, locate } = setup();
  await open();
  show([4], { open: [root(1)] });
  locate("derived", root(800));
  await settle();
  const old = [...windows];
  old[1].reject(staleCursor());
  await settle();
  assert.deepEqual(seen(), ["expired", "started"]);
  assert.equal(windows.length, 5, "the rebuilt query reads its first window anew");
  assert.deepEqual(windows[4].args[2], { cursor: "", offset: 0 });

  // What the old query still brings, stale or not, leaves the new one alone.
  old[2].reject(staleCursor());
  old[3].resolve(answer({ offset: 500 }));
  locations[0].resolve(found(800));
  entries[0].resolve([{ ...summary({ id: "old" }), rootGroupMatch: false }]);
  await settle();
  assert.deepEqual(seen(), []);
  windows[4].resolve(answer({ cursor: "c2", total: 500 }));
  await settle();
  assert.deepEqual([required(query.current()).windows.length, required(query.current()).entries.size], [5, 0]);
  show([2], { open: [root(1)] });
  await settle();
  assert.equal(required(windows.at(-1)).args[2].cursor, "c2");
  assert.equal(entries.length, 2, "the entries of the old version were not kept");

  // Away from the list nothing starts until it comes back.
  state.resumeOnExpiry = false;
  required(windows.at(-1)).reject(staleCursor());
  await settle();
  assert.equal(query.current(), null);
}

async function checkLocation() {
  const { conditions, query, windows, locations, entries, seen, open, statuses, loaded, locate, entriesOf } = setup();
  locate("derived");
  await settle();
  assert.equal(locations.length, 0, "there is no result to look in yet");
  await open();

  // A loaded group needs no request, only its entries.
  assert.equal(locate(root(5)), root(5));
  assert.equal(entries.length, 0);
  assert.equal(locate("derived", root(6)), root(6));
  assert.equal(locate("derived", root(6)), root(6));
  await settle();
  assert.deepEqual([locations.length, entries.length], [0, 1]);
  entries[0].resolve([{ ...summary({ id: "derived" }), rootGroupMatch: false }]);
  await settle();
  assert.deepEqual(seen(), ["entries"]);
  assert.equal(required(entriesOf(6)).items[0].id, "derived");

  // Any of the entry's groups will do: the nearest, wherever its window is.
  assert.equal(locate("derived", "", 12), "");
  locate("derived", "", 12);
  await settle();
  assert.deepEqual(locations.map(({ args }) => args[2]), [{ entryId: "derived", rootId: "", near: 12 }]);
  const kept = required(query.current()).windows[0].items;
  locations[0].resolve(found(7));
  await settle();
  assert.deepEqual(seen(), [`derived loaded ${root(7)}`]);
  assert.equal(required(query.current()).windows[0].items, kept, "a loaded window stays as it is");
  locate("derived", "", 480);
  await settle();
  assert.equal(locations.length, 2, "from another place another group can be the nearest");
  locations[1].resolve(found(450));
  await settle();
  assert.deepEqual(seen(), [`derived loaded ${root(450)}`]);
  assert.deepEqual(loaded(), [0, 4]);

  // A known group, and the last target only.
  locate("a", root(550));
  locate("b", root(750));
  locate("a", root(550));
  await settle();
  assert.deepEqual(locations.slice(2).map(({ args }) => args[2].rootId), [root(550), root(750)]);
  locations[3].resolve(found(750));
  await settle();
  assert.deepEqual(seen(), []);
  assert.equal(statuses()[7], "unloaded");
  locations[2].resolve(found(550));
  await settle();
  assert.deepEqual(seen(), [`a loaded ${root(550)}`]);

  locate("gone");
  await settle();
  required(locations.at(-1)).resolve({ ...answer(), items: [], metrics: [], location: { found: false } });
  await settle();
  locate("broken");
  await settle();
  required(locations.at(-1)).reject(new Error("expected failure"));
  await settle();
  assert.deepEqual(seen(), ["gone missing", "broken failed"]);
  assert.equal(required(query.current()).status, "success", "a failed search for an entry leaves the list alone");

  // The conditions change while the server looks. The next query looks for itself.
  locate("late");
  await settle();
  conditions.setText("x");
  required(locations.at(-1)).resolve(found(900));
  await settle();
  assert.deepEqual(seen(), []);
  assert.equal(windows.length, 1);
}

// An answer that nobody waits for any more must not touch the windows: it would
// drop those in view to make room around an entry the user has left.
async function checkAbandonedLocation() {
  const { query, locations, seen, open, visit, statuses, loaded, locate } = setup();
  await open();
  await visit(1);
  await visit(3);
  await visit(0);
  seen();
  const before = statuses();
  assert.equal(loaded().length, 5);

  // Another entry on screen is chosen.
  locate("a", root(950));
  await settle();
  assert.equal(locate(root(2)), root(2));
  locations[0].resolve(found(950));
  await settle();
  assert.deepEqual(statuses(), before);

  // Scrolling brings the group first, and then goes on.
  locate("a", root(650));
  await settle();
  await visit(6);
  await visit(1);
  seen();
  const after = statuses();
  locations[1].resolve(found(650));
  await settle();
  assert.deepEqual(statuses(), after);

  // Another entry is chosen, and its detail has to arrive before it is located.
  locate("a", root(750));
  await settle();
  query.abandonLocation();
  locations[2].resolve(found(750));
  await settle();
  assert.deepEqual(statuses(), after);
  assert.deepEqual(seen(), []);
  locate("a", root(750));
  await settle();
  assert.deepEqual(seen(), [`a loaded ${root(750)}`], "choosing the first one again still finds it");
}

// Another tab can add or remove entries. The answer then belongs to other
// results than the windows, whether or not their number has changed.
async function checkForeignLocation() {
  for (const total of [301, 300, 299]) {
    const { query, windows, locations, entries, seen, open, show, locate, statuses } = setup();
    await open({ total: 300 });
    show([0], { open: [root(1)] });
    locate("derived", root(250));
    await settle();
    const result = total > 300
      ? { ...found(250, { total, cursor: "c2" }), location: { ...found(250).location, windowIndex: 3, windowOffset: 300 } }
      : found(250, { total, cursor: "c2" });
    locations[0].resolve(result);
    await settle();
    assert.deepEqual(seen(), ["expired", "started"]);
    required(windows.at(-1)).resolve(answer({ total, cursor: "c2" }));
    await settle();
    locate("derived", root(250));
    show([0], { open: [root(1)] });
    await settle();
    assert.deepEqual([locations.length, entries.length], [2, 2], "no old answer was kept");
    locations[1].resolve(result);
    await settle();
    assert.deepEqual(seen(), ["first", `derived loaded ${root(250)}`]);
    assert.equal(statuses()[result.location.windowIndex], "success");
    assert.equal(required(query.current()).metrics.length, Math.ceil(total / SIZE));
  }
}

// A dictionary can be replaced by another with the same ID and timestamp.
async function checkReplacement() {
  const { query, windows, entries, seen, adopt, show } = setup();
  query.start();
  await settle();
  windows[0].resolve(answer({ name: "old", total: 300 }));
  await settle();
  show([1], { open: ["old-1"] });
  await settle();
  seen();
  adopt("d");
  assert.equal(query.current(), null, "the results went with the old instance");
  query.start();
  await settle();
  assert.equal(windows.length, 4);
  for (const request of windows.slice(1, 3)) request.resolve(answer({ name: "old", offset: 100, total: 300 }));
  entries[0].resolve([{ ...summary({ id: "old" }), rootGroupMatch: false }]);
  await settle();
  assert.deepEqual([windows.length, required(query.current()).status], [4, "loading"], "the new instance is read again");
}

// Each dictionary has its own results, and only a write to the one shown starts them again.
async function checkWrites() {
  const { state, query, data, windows, entries, seen, open, adopt, show } = setup();
  adopt("other");
  await open({ name: "d", total: 3 });
  show([0], { open: ["d-0"] });
  await settle();
  state.active = "other";
  assert.equal(query.current(), null);
  query.start();
  await settle();
  assert.equal(windows[1].args[0], "other");
  windows[1].resolve(answer({ name: "other", total: 3 }));
  await settle();
  entries[0].resolve([{ ...summary({ id: "late" }), rootGroupMatch: false }]);
  await settle();
  assert.equal(required(query.current()).entries.size, 0, "a late answer stays with its dictionary");
  data.moduleSaved(required(data.instance("d")), { id: "d", updatedAt: "v2", settings: workspace().settings });
  await settle();
  assert.equal(required(query.current()).windows[0].items[0].root.id, "other-0");
  assert.equal(windows.length, 2);
  seen();
  for (const saved of [{ docs: { markdown: "" } }, { settings: workspace().settings }]) {
    data.moduleSaved(required(data.instance("other")), { id: "other", updatedAt: `after ${Object.keys(saved)}`, ...saved });
    await settle();
    assert.equal(required(query.current()).status, "loading");
    required(windows.at(-1)).resolve(answer({ name: "other", total: 3 }));
    await settle();
    assert.deepEqual(seen(), ["started", "first"]);
  }
  assert.equal(windows.length, 4);
}

let failures = 0;
const log = console.error;
console.error = (error: unknown) => {
  assert.ok(error instanceof Error);
  assert.equal(error.message, "expected failure");
  failures += 1;
};
(async () => {
  for (const check of [
    checkOrder, checkWhileSaving, checkWindows, checkEntries, checkFailure, checkExpiry, checkLocation, checkAbandonedLocation,
    checkForeignLocation, checkReplacement, checkWrites,
  ]) await check();
  assert.equal(failures, 4, "each failure is logged once");
  console.log("Root group query checks passed.");
})().catch((error: unknown) => {
  log(error);
  process.exitCode = 1;
});
