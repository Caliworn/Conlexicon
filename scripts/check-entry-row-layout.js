const test = require("node:test");
const assert = require("node:assert/strict");
const { EntryRowLayout } = require("../app/components/entry-row-layout.ts");
const { EntryLabels } = require("../app/components/entry-labels.ts");
const { normalizeDictionarySettings } = require("../lib/dictionary-data-model.mts");

const entry = { id: "n", updatedAt: "now", lemma: "word", tags: [], effectiveTags: [], definitionPreviews: [] };
const group = { root: entry, derivedCount: 2, matchedDerivedCount: 0 };
const saved = [{ index: 0, offset: 0, status: "success", items: [entry] }];
const metric = { groupCount: 1, derivedCount: 2, derivedGroupCount: 1, matchedGroupCount: 0, matchedGroupDerivedCount: 0 };

function setup() {
  const dictionary = { id: "d", settings: normalizeDictionarySettings(), tagRegistry: [] };
  const labels = EntryLabels.create(() => dictionary);
  const sizes = new Map();
  const list = { items: [], sizes, estimatedItemHeight: 100, heightFor: key => sizes.get(key), sizeKey: key => key };
  const layout = EntryRowLayout.create({
    list, labels, pageSize: 1, expanded: () => true, expansion: () => ({ expandAll: true, search: false }),
    toggles: () => new Map(), filters: { current: () => null }, conditions: { fieldsKey: () => "", normalizedText: () => "" },
  });
  const active = { dictionaryId: "d", id: 1, total: 1, sort: "lemmaAsc" };
  function show(windows, root, entries = new Map()) {
    const draw = layout.build({ ...active, windows, ...(root && { metrics: [metric], entries }) });
    list.items = draw.rows.map(value => ({
      value, key: draw.options.getKey(value), estimatedHeight: draw.options.getEstimatedHeight(value),
    }));
    return draw;
  }
  return { dictionary, sizes, show, list, layout };
}

test("eviction measures only the outgoing mode and restores height to its unseen rows", () => {
  const { show, sizes, list } = setup();
  const empty = [{ ...saved[0], items: [], status: "evicted" }];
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
  const entries = new Map([["n", { status: "success", items: [{ ...entry, id: "x" }, { ...entry, id: "y" }] }]]);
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
  dictionary.tagRegistry = Array.from({ length: 10_000 }, (_, i) => ({ tag: "unrelated" + i }));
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
