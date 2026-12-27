import test from "node:test";
import assert from "node:assert/strict";
import { EntryRowLayout } from "../app/components/entry-row-layout.ts";
import { EntryLabels } from "../app/components/entry-labels.ts";
import { createEntryFilters } from "../app/workspace/entry-filters.ts";
import { createEntryConditions } from "../app/workspace/entry-conditions.ts";
import type { QueryWindow } from "../app/workspace/query-windows.ts";
import type { ListEntry } from "../app/workspace/entry-query-api.ts";
import type { RootGroup } from "../lib/api-contract.mts";
import { summary, workspace } from "./app-test-fixtures.mts";

type Context = Parameters<typeof EntryRowLayout.create>[0];
type Query = Parameters<ReturnType<typeof EntryRowLayout.create>["build"]>[0];
type GroupEntries = Extract<Query, { metrics: unknown }>["entries"];

const entry = summary({ id: "n", updatedAt: "now", lemma: "word" });
const group = { root: entry, rootMatches: false, derivedCount: 2, matchedDerivedCount: 0 };
const saved: QueryWindow<ListEntry>[] = [{ index: 0, offset: 0, status: "success", items: [entry] }];
const metric = { groupCount: 1, derivedCount: 2, derivedGroupCount: 1, matchedGroupCount: 0, matchedGroupDerivedCount: 0 };

function setup() {
  const dictionary = workspace({ id: "d" });
  const labels = EntryLabels.create(() => dictionary);
  const sizes = new Map<string, number>();
  const list: Context["list"] = {
    items: [], sizes, estimatedItemHeight: 100, heightFor: key => sizes.get(key) ?? 0, sizeKey: key => key,
  };
  const layout = EntryRowLayout.create({
    list, labels, pageSize: 1, expanded: () => true, expansion: () => ({ expandAll: true, search: false }),
    toggles: () => new Map(), conditions: createEntryConditions(() => dictionary),
    filters: createEntryFilters({ dictionary: () => dictionary, changed() {} }),
  });
  const active = {
    dictionaryId: "d", id: 1, total: 1, sort: "lemmaAsc" as const, status: "success" as const, key: "key", cursor: "",
    visible: new Set<number>(), filter: null, search: { text: "", fields: [], fuzzyFields: [] }, searchSummary: null,
  };
  function show(...args: [QueryWindow<ListEntry>[]] | [QueryWindow<RootGroup>[], true, GroupEntries?]) {
    const draw = layout.build(args.length !== 1
      ? { ...active, windows: args[0], metrics: [metric], entries: args[2] ?? new Map() }
      : { ...active, windows: args[0] });
    list.items = draw.rows.map(value => ({
      value, key: draw.options.getKey(value), estimatedHeight: draw.options.getEstimatedHeight(value),
      sizeCacheKey: draw.options.getSizeCacheKey(value), rawSizeCacheKey: draw.options.getSizeCacheKey(value),
    }));
    return draw;
  }
  return { dictionary, sizes, show, list, layout };
}

test("eviction measures only the outgoing mode and restores height to its unseen rows", () => {
  const { show, sizes, list } = setup();
  const empty: QueryWindow<never>[] = [{ ...saved[0], items: [], status: "evicted" }];
  show(saved);
  sizes.set("entry:n", 69);
  show(empty);
  assert.equal(list.items[0].estimatedHeight, 69);
  show([{ ...saved[0], items: [group] }], true);
  assert.deepEqual(EntryRowLayout.openGroups(list.items.map(item => item.value)), ["n"]);
  sizes.set("root:n", 129);
  sizes.set("derived-status:n:idle", 93);
  show(empty, true);
  assert.equal(list.items[0].estimatedHeight, 222);
  show(saved);
  assert.equal(list.items[0].estimatedHeight, 69);
  assert.equal(EntryRowLayout.layoutRows(list.items).total, 1);
  const entries: GroupEntries = new Map([["n", {
    status: "success", items: ["x", "y"].map(id => ({ ...entry, id, rootGroupMatch: false })),
  }]]);
  show([{ ...saved[0], items: [group] }], true, entries);
  assert.equal(list.items.length, 3);
  assert.ok(Math.abs(list.items.reduce((sum, item) => sum + item.estimatedHeight, 0) - 222) < 1e-6);
  assert.deepEqual(list.items.map(item => EntryRowLayout.rootIndex(item.value, 0.3)), [0, 0, 0]);
  assert.deepEqual(list.items.map(item => item.key), ["root:n", "derived:n:x", "derived:n:y"]);
});

test("measurement keys change with the registry without retaining thousands of unrelated labels", () => {
  const { dictionary, show } = setup();
  const key = () => {
    const draw = show(saved);
    return draw.options.getSizeCacheKey(draw.rows[0]);
  };
  const first = key();
  assert.equal(first, key());
  dictionary.tagRegistry = Array.from({ length: 10_000 }, (_, i) => ({
    tag: "unrelated" + i, partOfSpeech: false, displayLabel: "", color: "", displayAmbiguous: false,
  }));
  const second = key();
  assert.notEqual(first, second);
  assert.ok(!second.includes("unrelated"));
  assert.equal(key(), second);
  dictionary.settings.entryListRawTagDisplay = !dictionary.settings.entryListRawTagDisplay;
  assert.notEqual(key(), second);
});

test("compact and comfortable cards cannot reuse each other's measured heights", () => {
  const { show, list } = setup();
  const key = () => {
    const draw = show(saved);
    return draw.options.getSizeCacheKey(draw.rows[0]);
  };
  const compact = key();
  list.estimatedItemHeight = 145;
  assert.notEqual(key(), compact);
  list.estimatedItemHeight = 100;
  assert.equal(key(), compact);
});
