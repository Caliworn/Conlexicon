import { required } from "./test-assertions.mts";
// The list's search, filters and query as the browser runs them, with every
// response held back so that a check decides what arrives when.
import assert from "node:assert/strict";
import { heldRead, summary, workspace } from "./app-test-fixtures.mts";
import type * as api from "../app/workspace/entry-query-api.ts";
import { normalizeEntryFilter } from "../lib/entry-query-model.mts";
import { createDictionaries } from "../app/workspace/dictionaries.ts";
import { createEntryConditions } from "../app/workspace/entry-conditions.ts";
import { createEntryFilters, type StructureVariant } from "../app/workspace/entry-filters.ts";
import { createEntryQuery } from "../app/workspace/entry-query.ts";

const SIZE = 200;
const id = (index: number) => `entry-${index}`;
const part = (name: string, extra: Partial<StructureVariant> = {}) => ({
  titleDescriptor: { key: name }, filter: normalizeEntryFilter({ part: name }), searchScope: null, initialSearchText: "", ...extra,
});
const staleCursor = () => Object.assign(new Error("Query cursor is stale"), { code: "query_cursor_stale" });
// Lets every settled promise run its handlers.
const settle = () => new Promise(setImmediate);

// What the server answers for the window at `offset`.
function answer({ total = 2000, offset = 0, cursor = "c1", name = "entry", resultSummary = null }: {
  total?: number; offset?: number; cursor?: string; name?: string; resultSummary?: api.EntryWindow["resultSummary"];
} = {}): api.EntryWindow {
  const count = Math.max(0, Math.min(SIZE, total - offset));
  return {
    items: Array.from({ length: count }, (_, index) => summary({ id: `${name}-${offset + index}` })),
    total, cursor, searchSummary: null, resultSummary,
  };
}

function setup() {
  const { send: readEntryWindow, calls: requests } = heldRead<typeof api.readEntryWindow>();
  const { send: readEntryLocation, calls: locations } = heldRead<typeof api.readEntryLocation>();
  const { send: readFilterFacts, calls: factRequests } = heldRead<typeof api.readFilterFacts>();
  const events: string[] = [];
  const state = { active: "d", selected: "", resumeOnExpiry: true };
  const dictionary = () => data.get(state.active) ?? null;
  const conditions = createEntryConditions(dictionary);
  const filters = createEntryFilters({ dictionary, changed: () => events.push("facts") }, { readFilterFacts });
  const query = createEntryQuery({
    dictionary,
    selectedId: () => state.selected,
    started: () => events.push("started"),
    arrived: (first) => events.push(first ? "first" : "window"),
    failed: () => events.push("failed"),
    located: (entryId, outcome) => events.push(`${outcome} ${entryId}`),
    expired() {
      events.push("expired");
      if (state.resumeOnExpiry) query.start();
    },
  }, conditions, filters, { readEntryWindow, readEntryLocation });
  const data = createDictionaries({
    activeId: () => state.active,
    lists: [query, filters],
    entryReads: { invalidateDetails() {}, invalidateRelations() {}, cacheDetail() {} },
    resetEntries: query.reset, resetTags() {}, resetRoots() {}, resumeEntries: query.start,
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
    required(requests.at(-1)).resolve(answer(options));
    await settle();
    seen();
  }
  const statuses = () => required(query.current()).windows.map((window) => window.status);
  const show = (visible: number[], load = true) => query.show(new Set(visible), { load });
  return { state, conditions, filters, query, data, adopt, requests, locations, factRequests, seen, open, statuses, show };
}

// Only the results of the conditions as they are now can be current.
async function checkOrder() {
  const { conditions, query, requests, seen } = setup();
  assert.equal(query.current(), null);
  query.start();
  query.start();
  await settle();
  assert.equal(requests.length, 1, "asking again for the same results starts nothing");
  assert.equal(required(query.current()).status, "loading");

  for (const text of ["a", "ab", "abc"]) {
    conditions.setText(text);
    assert.equal(query.current(), null, "a typed search is not the query on its way");
    query.start();
  }
  await settle();
  assert.equal(requests.length, 1, "one search is sent at a time");
  // A request takes the search it was started with, whatever is typed before it is sent.
  conditions.setText("abcd");
  requests[0].resolve(answer({ name: "plain" }));
  await settle();
  assert.equal(requests.length, 2, "the searches in between are never sent");
  assert.equal(requests[1].args[1].search.text, "abc");
  assert.deepEqual(seen(), ["started", "started", "started", "started"], "a replaced query reports nothing");

  // Back at the text the request was sent for, its results count, before or after they arrive.
  requests[1].resolve(answer({ name: "abc" }));
  await settle();
  assert.equal(query.current(), null);
  conditions.setText("abc");
  query.start();
  assert.equal(required(query.current()).status, "success");
  assert.equal(required(query.current()).windows[0].items[0].id, "abc-0");

  conditions.setText("");
  query.start();
  await settle();
  assert.equal(requests.length, 2, "a late response is kept for the query it belongs to");
  assert.equal(required(query.current()).windows[0].items[0].id, "plain-0");
}

async function checkConditions() {
  const { state, conditions, filters, query, requests, open, adopt } = setup();
  await open();
  const all = conditions.fields();
  assert.ok(conditions.hasDefaultFields());
  conditions.setSort("updatedDesc");
  assert.equal(query.current(), null);
  await open();
  assert.equal(required(requests.at(-1)).args[1].sort, "updatedDesc");
  conditions.setFields({ ...all, notes: { ...all.notes, enabled: false } });
  assert.equal(conditions.hasDefaultFields(), false);
  await open();
  const { fields, fuzzyFields } = required(requests.at(-1)).args[1].search;
  assert.ok(!fields.includes("notes") && !fuzzyFields.includes("notes") && fields.includes("lemma"));

  // The fields belong to one dictionary, until it is deleted or replaced.
  adopt("other");
  state.active = "other";
  assert.ok(conditions.hasDefaultFields());
  state.active = "d";
  assert.equal(conditions.hasDefaultFields(), false);
  conditions.forget("d");
  assert.ok(conditions.hasDefaultFields());

  // A filter can bring the fields to search. The user's own stay as they were.
  conditions.setText("x");
  filters.open([part("n", { searchScope: { fields: ["lemma"], fuzzyFields: [] } })]);
  query.start();
  await settle();
  assert.deepEqual(required(requests.at(-1)).args[1].search, { text: "x", fields: ["lemma"], fuzzyFields: [] });
}

async function checkWhileSaving() {
  const { query, requests, open } = setup();
  await open();
  query.show(new Set([3]), { load: true, prefetch: false });
  await settle();
  const offsets = () => requests.slice(1).map(item => item.args[2].offset);
  assert.deepEqual(offsets(), [SIZE * 3], "only the visible window during a write");
  query.show(new Set([3]), { load: true });
  await settle();
  assert.deepEqual(offsets(), [SIZE * 3, SIZE * 2, SIZE * 4], "resume prefetch after a refused write");
}

async function checkWindows() {
  const { state, query, requests, seen, open, statuses, show } = setup();
  await open({ total: 2100 });
  assert.equal(statuses().length, 11);
  assert.deepEqual(requests[0].args[2], { cursor: "", offset: 0 });
  assert.equal(required(query.current()).windows[10].offset, 2000);

  show([4], false);
  assert.equal(requests.length, 1, "a drag only notes what is in view");
  show([4]);
  show([4]);
  await settle();
  // In view first, then the neighbours, each once.
  assert.deepEqual(requests.slice(1).map(({ args }) => args[2].offset), [800, 600, 1000]);
  assert.ok(requests.slice(1).every(({ args }) => args[2].cursor === "c1"));
  for (const request of requests.slice(1)) request.resolve(answer({ total: 2100, offset: request.args[2].offset }));
  await settle();
  assert.deepEqual(seen(), ["window", "window", "window"]);

  // Seven are loaded after this. The farthest go, but not the selected entry's window.
  state.selected = id(3);
  show([9]);
  await settle();
  assert.deepEqual(requests.slice(4).map(({ args }) => args[2].offset), [1800, 1600, 2000]);
  for (const request of requests.slice(4)) request.resolve(answer({ total: 2100, offset: request.args[2].offset }));
  await settle();
  assert.deepEqual(statuses().flatMap((status, index) => (status === "success" ? [index] : [])), [0, 5, 8, 9, 10]);
  assert.deepEqual(statuses().flatMap((status, index) => (status === "evicted" ? [index] : [])), [3, 4]);
  assert.equal(required(query.current()).windows[10].items.length, 100);

  // An evicted window is only read again when it is in view itself.
  const before = requests.length;
  show([5]);
  await settle();
  assert.deepEqual(requests.slice(before).map(({ args }) => args[2].offset), [1200]);
  show([4]);
  await settle();
  assert.deepEqual(requests.slice(before).map(({ args }) => args[2].offset), [1200, 800]);
}

async function checkFailure() {
  const { conditions, query, requests, locations, seen, open, show } = setup();
  query.start();
  await settle();
  requests[0].reject(new Error("expected failure"));
  await settle();
  assert.deepEqual(seen(), ["started", "failed"]);
  assert.equal(required(query.current()).status, "error");
  query.start();
  await settle();
  assert.equal(requests.length, 1, "a failed query is not repeated by itself");
  query.discard();
  await open();
  assert.equal(requests.length, 2);

  // Two windows of a query fail together, a third still arrives. One failure is enough.
  show([4]);
  await settle();
  requests[2].reject(new Error("expected failure"));
  requests[3].reject(new Error("expected failure"));
  requests[4].resolve(answer({ offset: 1000 }));
  await settle();
  assert.deepEqual(seen(), ["failed"]);
  assert.equal(required(query.current()).status, "error");
  assert.deepEqual(required(query.current()).windows, []);

  // An entry found after its list failed has no window to go to. Reading the
  // list again looks for it anew.
  query.discard();
  await open();
  query.locate(id(900));
  show([6]);
  await settle();
  required(requests.at(-1)).reject(new Error("expected failure"));
  await settle();
  locations[0].resolve({ ...answer({ offset: 800 }), location: { found: true as const, windowIndex: 4, windowOffset: 800 } });
  await settle();
  assert.deepEqual(seen(), ["failed"]);
  assert.deepEqual(required(query.current()).windows, []);

  // The failure of a replaced query is nobody's business.
  conditions.setText("a");
  query.start();
  await settle();
  conditions.setText("b");
  query.start();
  required(requests.at(-1)).reject(new Error("must not be reported"));
  await settle();
  assert.equal(required(query.current()).status, "loading");
  assert.deepEqual(seen(), ["started", "started"]);
}

async function checkExpiry() {
  const { state, query, requests, locations, seen, open, show } = setup();
  await open();
  show([4]);
  query.locate(id(1700));
  await settle();
  const old = [...requests];
  old[1].reject(staleCursor());
  await settle();
  assert.deepEqual(seen(), ["expired", "started"]);
  await settle();
  assert.equal(requests.length, 5, "the rebuilt query reads its first window anew");
  assert.deepEqual(requests[4].args[2], { cursor: "", offset: 0 });

  // What the old query still brings, stale or not, leaves the new one alone.
  old[2].reject(staleCursor());
  old[3].resolve(answer({ offset: 1000 }));
  locations[0].resolve({ ...answer({ offset: 1600 }), location: { found: true as const, windowIndex: 8, windowOffset: 1600 } });
  await settle();
  assert.deepEqual(seen(), []);
  requests[4].resolve(answer({ cursor: "c2", total: 1000 }));
  await settle();
  assert.deepEqual(seen(), ["first"]);
  assert.equal(required(query.current()).windows.length, 5);
  show([2]);
  await settle();
  assert.equal(required(requests.at(-1)).args[2].cursor, "c2");

  // Away from the list nothing starts until it comes back.
  state.resumeOnExpiry = false;
  required(requests.at(-1)).reject(staleCursor());
  await settle();
  assert.equal(query.current(), null);
}

async function checkLocation() {
  const { state, conditions, query, requests, locations, seen, open, statuses, show } = setup();
  query.locate(id(900));
  await settle();
  assert.equal(locations.length, 0, "there is no result to look in yet");
  await open();
  query.locate(id(5));
  assert.equal(locations.length, 0, "a loaded entry needs no request");

  const found = (index: number, cursor?: string) => ({
    ...answer({ offset: Math.floor(index / SIZE) * SIZE, cursor }),
    location: { found: true as const, windowIndex: Math.floor(index / SIZE), windowOffset: Math.floor(index / SIZE) * SIZE },
  });
  query.locate(id(900));
  query.locate(id(900));
  await settle();
  assert.equal(locations.length, 1);
  locations[0].resolve(found(900));
  await settle();
  assert.deepEqual(seen(), [`loaded ${id(900)}`]);
  assert.equal(statuses()[4], "success");
  assert.equal(statuses()[3], "unloaded");

  // A, then B, then A again: only the last target is reported, and the first request is shared.
  query.locate(id(1100));
  query.locate(id(1500));
  query.locate(id(1100));
  await settle();
  assert.equal(locations.length, 3);
  locations[2].resolve(found(1500));
  await settle();
  assert.deepEqual(seen(), []);
  assert.equal(statuses()[7], "unloaded");
  locations[1].resolve(found(1100));
  await settle();
  assert.deepEqual(seen(), [`loaded ${id(1100)}`]);

  // The window with the target stays, however far from what is in view.
  for (const index of [1300, 1500, 1700, 1900]) {
    query.locate(id(index));
    await settle();
    required(locations.at(-1)).resolve(found(index));
    await settle();
  }
  assert.equal(statuses().filter((status) => status === "success").length, 5);
  assert.equal(statuses()[9], "success");
  seen();

  query.locate("gone");
  await settle();
  required(locations.at(-1)).resolve({ ...answer({ total: 2000 }), items: [], location: { found: false } });
  await settle();
  query.locate("broken");
  await settle();
  required(locations.at(-1)).reject(new Error("expected failure"));
  await settle();
  assert.deepEqual(seen(), ["missing gone", "failed broken"]);
  assert.equal(required(query.current()).status, "success", "a failed search for an entry leaves the list alone");

  // The conditions change while the server looks. The next query looks for itself.
  query.locate("late");
  await settle();
  conditions.setText("x");
  required(locations.at(-1)).resolve({ ...answer(), items: [], location: { found: false } });
  await settle();
  assert.deepEqual(seen(), []);
  assert.equal(state.selected, "");
  assert.equal(requests.length, 1);
  show([1]);
  assert.equal(requests.length, 1, "the old rows start no reads for the new conditions");
}

// An answer that nobody waits for any more must not touch the windows: it would
// drop those in view to make room around an entry the user has left.
async function checkAbandonedLocation() {
  const { state, query, requests, locations, seen, open, statuses, show } = setup();
  await open();
  const load = async (...visible: number[]) => {
    const sent = requests.length;
    show(visible);
    await settle();
    for (const request of requests.slice(sent)) request.resolve(answer({ offset: request.args[2].offset }));
    await settle();
  };
  const found = (window: number) => ({ ...answer({ offset: window * SIZE }), location: { found: true as const, windowIndex: window, windowOffset: window * SIZE } });
  await load(1);
  await load(3);
  await load(0);
  seen();
  const before = statuses();
  assert.equal(before.filter((status) => status === "success").length, 5);

  // The user picks an entry on screen while the first one is being located.
  query.locate(id(1900));
  await settle();
  state.selected = id(2);
  query.locate(id(2));
  locations[0].resolve(found(9));
  await settle();
  assert.deepEqual(statuses(), before);
  assert.deepEqual(seen(), []);

  // Scrolling brings the entry first, and then goes on.
  query.locate(id(1300));
  await settle();
  await load(6);
  await load(1);
  seen();
  const after = statuses();
  locations[1].resolve(found(6));
  await settle();
  assert.deepEqual(statuses(), after);
  assert.deepEqual(seen(), []);

  // Another entry is chosen, and its detail has to arrive before it is located.
  query.locate(id(1500));
  await settle();
  query.abandonLocation();
  locations[2].resolve(found(7));
  await settle();
  assert.deepEqual(statuses(), after);
  assert.deepEqual(seen(), []);

  // Choosing the first one again still finds it.
  query.locate(id(1500));
  await settle();
  assert.equal(statuses()[7], "success");
  assert.deepEqual(seen(), [`loaded ${id(1500)}`]);
}

// Another tab can add or remove entries. The answer then belongs to other
// results than the windows, whether or not their number has changed.
async function checkForeignLocation() {
  for (const [total, location] of [
    [601, { found: true, windowIndex: 3, windowOffset: 600 }],
    [600, { found: true, windowIndex: 1, windowOffset: 200 }],
    [599, { found: false }],
  ] as const) {
    const { query, requests, locations, seen, open, statuses } = setup();
    await open({ total: 600 });
    query.locate(id(599));
    await settle();
    const result = { ...answer({ total, offset: location.found ? location.windowOffset : 0, cursor: "c2" }), location };
    locations[0].resolve(result);
    await settle();
    assert.deepEqual(seen(), ["expired", "started"]);
    requests[1].resolve(answer({ total, cursor: "c2" }));
    await settle();
    query.locate(id(599));
    await settle();
    assert.equal(locations.length, 2, "the old answer was not kept");
    locations[1].resolve(result);
    await settle();
    assert.deepEqual(seen(), ["first", `${location.found ? "loaded" : "missing"} ${id(599)}`]);
    if (location.found) assert.equal(statuses()[location.windowIndex], "success");
  }
}

async function checkFacts() {
  const { state, conditions, filters, query, data, factRequests, requests, seen, adopt } = setup();
  const variants = [part("empty", { available: false }), part("n"), part("v"), part("adj", { available: true })];
  filters.open(variants);
  assert.equal(required(filters.current()).titleDescriptor.key, "n", "a variant known to be empty is passed over");
  filters.loadFacts();
  filters.loadFacts();
  assert.equal(factRequests.length, 1);
  assert.deepEqual(factRequests[0].args[1].map((filter) => filter.part), ["n", "v"]);
  factRequests[0].resolve([true, false]);
  await settle();
  assert.deepEqual(seen(), ["facts"]);
  assert.ok(filters.cycle());
  assert.equal(required(filters.current()).titleDescriptor.key, "adj");
  assert.ok(filters.cycle());
  assert.equal(required(filters.current()).titleDescriptor.key, "n");
  filters.loadFacts();
  assert.equal(factRequests.length, 1, "known facts are not asked for again");

  // The new version has facts of its own, and an answer about the old one cannot settle them.
  filters.open([part("num"), part("prep")]);
  filters.loadFacts();
  data.moduleSaved(required(data.instance("d")), { id: "d", updatedAt: "v2", docs: { markdown: "" } });
  filters.loadFacts();
  assert.equal(factRequests.length, 3);
  factRequests[1].resolve([false, false]);
  await settle();
  assert.ok(filters.canCycle());
  factRequests[2].reject(new Error("expected failure"));
  await settle();
  assert.ok(!seen().includes("facts"));
  filters.loadFacts();
  assert.equal(factRequests.length, 4, "facts that could not be read are asked for again");
  factRequests[3].resolve([true, false]);
  await settle();
  assert.equal(filters.canCycle(), false);

  // A list query settles its own filter: no results, unless a search was the reason.
  conditions.setText("rare");
  filters.open([part("intj"), part("num")]);
  query.reset();
  query.start();
  await settle();
  function requestedPart() {
    const { filter } = required(requests.at(-1)).args[1];
    return filter && "filter" in filter ? filter.filter.part : null;
  }
  while (requestedPart() !== "intj") {
    required(requests.at(-1)).resolve(answer());
    await settle();
  }
  required(requests.at(-1)).resolve(answer({ total: 0 }));
  await settle();
  assert.ok(filters.cycle() && filters.canCycle(), "a search without results says nothing about the filter");
  conditions.setText("");
  assert.ok(filters.cycle());
  query.start();
  await settle();
  required(requests.at(-1)).resolve(answer({ total: 0 }));
  await settle();
  assert.ok(filters.cycle());
  assert.equal(filters.canCycle(), false);

  // More variants than one request takes.
  adopt("other");
  state.active = "other";
  filters.open(Array.from({ length: 20 }, (_, index) => part(`p${index}`)));
  filters.loadFacts();
  assert.deepEqual(factRequests.slice(4).map(({ args }) => args[1].length), [16, 4]);
}

async function checkResultCounts() {
  const { filters, query, requests } = setup();
  const source = { type: "ipaDistribution", version: 1, options: {} } as const;
  const bucket = (value: string, resultCount: number) => ({
    titleDescriptor: { key: value }, resultSource: source, category: "unit", value, scope: "", resultCount,
  });
  const variants = [bucket("t", 3), bucket("k", 2), bucket("p", 1)];
  filters.open(variants);
  query.start();
  await settle();
  const rows = [{ value: "t", entryCount: 4, occurrenceCount: 9 }, { value: "p", entryCount: 1, occurrenceCount: 1 }];
  requests[0].resolve(answer({ total: 4, resultSummary: {
    dictionaryEntryCount: 4, ipaEntryCount: 4, unitOccurrenceCount: 10, syllableEntryCount: 0,
    syllableOccurrenceCount: 0, averageSyllablesPerIpaEntry: 0,
    distributions: { units: rows, initials: [], finals: [], syllableCounts: [] },
  } }));
  await settle();
  function currentResult() {
    const current = filters.current();
    assert.ok(current && "resultSource" in current);
    return current;
  }
  assert.equal(currentResult().resultCount, 4);
  assert.ok(filters.cycle());
  assert.equal(currentResult().value, "p", "a bucket that has gone is passed over");
  assert.deepEqual(variants.map((variant) => variant.resultCount), [3, 2, 1], "the report's own action keeps its counts");
}

// A dictionary can be replaced by another with the same ID and timestamp.
async function checkReplacement() {
  const { state, filters, query, data, requests, factRequests, seen, adopt } = setup();
  filters.open([part("n"), part("v")]);
  filters.loadFacts();
  query.start();
  await settle();
  adopt("d");
  query.reset();
  query.start();
  filters.loadFacts();
  requests[0].resolve(answer({ name: "old" }));
  factRequests[0].resolve([false, false]);
  await settle();
  assert.equal(requests.length, 2, "the new instance is read again");
  assert.equal(required(query.current()).status, "loading");
  assert.ok(filters.canCycle(), "facts of the replaced instance do not count");
  requests[1].resolve(answer({ name: "new", total: 3 }));
  factRequests[1].resolve([true, true]);
  await settle();
  assert.deepEqual(seen(), ["started", "started", "facts", "first"]);
  query.reset();
  query.start();
  await settle();
  assert.equal(requests.length, 2);
  assert.equal(required(query.current()).windows[0].items[0].id, "new-0", "the old response was not kept");

  // Each dictionary has its own results, and a write to one leaves the other's in place.
  adopt("other");
  state.active = "other";
  filters.clear();
  assert.equal(query.current(), null);
  query.start();
  await settle();
  assert.equal(requests[2].args[0], "other");
  requests[2].resolve(answer({ name: "other" }));
  await settle();
  data.moduleSaved(required(data.instance("d")), { id: "d", updatedAt: "v2", docs: { markdown: "" } });
  assert.equal(required(query.current()).windows[0].items[0].id, "other-0");
  assert.equal(requests.length, 3);
  data.moduleSaved(required(data.instance("other")), { id: "other", updatedAt: "v2", docs: { markdown: "" } });
  await settle();
  assert.equal(requests.length, 4);
  assert.equal(required(query.current()).status, "loading");
}

const expected: Error[] = [];
const log = console.error;
console.error = (error: unknown) => {
  assert.ok(error instanceof Error);
  assert.equal(error.message, "expected failure");
  expected.push(error);
};
(async () => {
  for (const check of [
    checkOrder, checkWhileSaving, checkConditions, checkWindows, checkFailure, checkExpiry, checkLocation, checkAbandonedLocation,
    checkForeignLocation, checkFacts, checkResultCounts, checkReplacement,
  ]) await check();
  assert.equal(expected.length, 5, "each failure is logged once");
  console.log("Entry list query, filter and location checks passed.");
})().catch((error: unknown) => {
  log(error);
  process.exitCode = 1;
});
