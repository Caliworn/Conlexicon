// Read every kind of list query through the browser's own operations. The
// counts that the filters take over come from the same responses.
const assert = require("node:assert/strict");
const { request } = require("../app/core/api.ts");
const { createEntryConditions } = require("../app/workspace/entry-conditions.ts");
const { createEntryFilters } = require("../app/workspace/entry-filters.ts");
const {
  ENTRY_WINDOW_SIZE, QUALITY_SOURCE, readEntryLocation, readEntryWindow, readFilterFacts,
} = require("../app/workspace/entry-query-api.ts");
const {
  ROOT_GROUP_WINDOW_SIZE, readRootGroupEntries, readRootGroupLocation, readRootGroupWindow,
} = require("../app/workspace/root-group-query-api.ts");
const { normalizeEntryFilter } = require("../lib/entry-query-model.mts");

const TOTAL = 450;
const start = { cursor: "", offset: 0 };
const variant = (type, category, value = "", scope = "") => ({
  titleDescriptor: { key: category }, resultSource: { type, version: 1, options: {} }, category, value, scope, resultCount: 1,
});

// Change one field of a real HTTP success. The error belongs at the
// transport boundary, before any cursor, layout or row can be cached.
async function invalidWindow(read, corrupt, error = /^Error: Invalid list window/) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    const response = await originalFetch(...args);
    assert.equal(response.status, 200);
    const result = await response.json();
    corrupt(result);
    return Response.json(result);
  };
  try {
    await assert.rejects(read, error);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// Requires the caller's fetch to reach the server (scripts/entry-api-contract.js).
async function checkListQueryApi() {
  const id = "dict-list-query";
  const lemma = (index) => `w${String(index).padStart(3, "0")}`;
  await request("POST /api/import", {
    params: {}, query: {},
    body: {
      id,
      entries: Array.from({ length: TOTAL }, (_, index) => ({
        id: `e/${index}`, lemma: lemma(index), pronunciation: index % 3 ? "ta" : "", tags: [index % 2 ? "odd" : "even"],
        definitions: [{ meaning: index === 7 ? "a rare gloss" : "common" }],
      })),
    },
  });
  const dictionary = await request("GET /api/dictionaries/:id", { params: { id } });
  const conditions = createEntryConditions(() => dictionary);
  const query = (filter = null) => ({ filter, search: conditions.search(), sort: conditions.sort() });

  const first = await readEntryWindow(id, query(), start);
  assert.equal(first.items.length, ENTRY_WINDOW_SIZE);
  assert.equal(first.total, TOTAL);
  assert.equal(first.searchSummary, null);
  const last = await readEntryWindow(id, query(), { cursor: first.cursor, offset: 400 });
  assert.equal(last.cursor, first.cursor, "every window names the same query");
  assert.deepEqual([last.items.length, last.items[0].lemma, last.items.at(-1).lemma], [50, lemma(400), lemma(449)]);
  const located = await readEntryLocation(id, query(), "e/250");
  assert.equal(located.cursor, first.cursor);
  assert.deepEqual([located.location.found, located.location.windowIndex, located.location.windowOffset], [true, 1, 200]);
  assert.equal(located.items[50].id, "e/250");
  const plain = () => readEntryWindow(id, query(), start);
  await invalidWindow(plain, result => { result.items.pop(); });
  await invalidWindow(plain, result => { result.items[0].parts = {}; });
  await invalidWindow(plain, result => { result.items[0].id = result.items[1].id; });
  await invalidWindow(() => readEntryWindow(id, query(), { cursor: first.cursor, offset: 200 }),
    result => { result.pageInfo.windowCursor = "another cursor"; });
  await invalidWindow(() => readEntryLocation(id, query(), "e/250"), result => { result.location.windowIndex++; });
  await invalidWindow(() => readEntryLocation(id, query(), "e/250"), result => { result.items[50].id = "elsewhere"; });

  conditions.setSort("lemmaDesc");
  assert.equal((await readEntryWindow(id, query(), start)).items[0].lemma, lemma(449));
  conditions.setSort("lemmaAsc");
  conditions.setText("  rare ");
  const searched = await readEntryWindow(id, query(), start);
  assert.deepEqual([searched.total, searched.searchSummary.matchedEntryCount], [1, 1]);
  const { field, value, sourceType, sourcePosition } = searched.items[0].searchHits[0];
  assert.deepEqual([field, value, sourceType, sourcePosition], ["definitions", "a rare gloss", "definition", 0]);
  const fields = structuredClone(conditions.fields());
  fields.definitions.enabled = false;
  conditions.setFields(fields);
  assert.equal((await readEntryWindow(id, query(), start)).total, 0);
  const missing = await readEntryLocation(id, query(), "e/7");
  assert.equal(missing.location.found, false);
  assert.equal(missing.cursor, (await readEntryWindow(id, query(), start)).cursor);
  conditions.setText("");

  const withPart = (tag) => ({ filter: normalizeEntryFilter({ tags: { values: [tag], mode: "any" } }) });
  assert.equal((await readEntryWindow(id, query(withPart("odd")), start)).total, TOTAL / 2);
  assert.deepEqual(await readFilterFacts(id, [withPart("odd").filter, withPart("none").filter]), [true, false]);

  // Both kinds of result, their windows, locations and counts.
  const filters = createEntryFilters({ dictionary: () => dictionary, changed() {} });
  const results = [
    [variant("ipaAutoCompare", "strictMismatch"), null],
    [variant("ipaDistribution", "initial", "t"), 300],
    [variant("ipaDistribution", "syllableCount", "1"), 300],
    [variant("morphologyAnalysis", "assignment", "unassigned"), TOTAL],
    [variant("morphologyAnalysis", "mode", "auto"), TOTAL],
    [variant("morphologyAnalysis", "override", "any"), 0],
    [variant(QUALITY_SOURCE.type, "all"), 150],
    [variant(QUALITY_SOURCE.type, "module", "ipa"), 150],
    [variant(QUALITY_SOURCE.type, "severity", "low"), 150],
  ];
  for (const [filter, total] of results) {
    const name = `${filter.resultSource.type} ${filter.category} ${filter.value}`;
    const result = await readEntryWindow(id, query(filter), start);
    if (total !== null) assert.equal(result.total, total, name);
    filters.open([filter]);
    filters.recordCounts(result.resultSummary);
    assert.equal(filters.current().resultCount, result.total, name);
    if (!result.items.length) continue;
    const target = result.items[0];
    assert.ok(target.lemma, name);
    assert.equal(Boolean(target.qualityIssues?.length), filter.resultSource.type === QUALITY_SOURCE.type, name);
    const found = await readEntryLocation(id, query(filter), target.id);
    assert.deepEqual([found.location.found, found.location.windowIndex, found.items[0].id], [true, 0, target.id], name);
    assert.equal(found.cursor, result.cursor, name);
    if (result.total > ENTRY_WINDOW_SIZE) {
      const next = await readEntryWindow(id, query(filter), { cursor: result.cursor, offset: ENTRY_WINDOW_SIZE });
      assert.equal(next.items.length, Math.min(ENTRY_WINDOW_SIZE, result.total - ENTRY_WINDOW_SIZE), name);
      assert.notEqual(next.items[0].id, target.id, name);
    }
  }
  // A table that has gone counts as empty instead of failing.
  const summary = (await readEntryWindow(id, query(results[4][0]), start)).resultSummary;
  filters.open([variant("morphologyAnalysis", "table", "gone"), variant("morphologyAnalysis", "overrideTable", "gone", "any")]);
  filters.recordCounts(summary);
  assert.deepEqual([filters.current().resultCount, filters.canCycle()], [0, false]);

  // Any write ends the cursor.
  await request("POST /api/dictionaries/:id/entries", { params: { id }, body: { lemma: "new" } });
  assert.notEqual((await readEntryLocation(id, query(), "e/250")).cursor, first.cursor);
  await assert.rejects(readEntryWindow(id, query(), { cursor: first.cursor, offset: 200 }), { status: 409, code: "query_cursor_stale" });
}

// 250 roots. The first and the last but one share a derived entry.
async function checkRootGroupQueryApi() {
  const id = "dict-root-query";
  const lemma = (index) => `r${String(index).padStart(3, "0")}`;
  const derived = (name, ...roots) => ({
    id: `d/${name}`, lemma: `derived ${name}`, etymology: { sources: roots.map((index) => ({ entryId: `r/${index}`, text: lemma(index) })) },
  });
  await request("POST /api/import", {
    params: {}, query: {},
    body: {
      id,
      entries: [
        ...Array.from({ length: 250 }, (_, index) => ({ id: `r/${index}`, lemma: lemma(index) })),
        derived("both", 0, 248), derived("one", 0),
      ],
    },
  });
  const dictionary = await request("GET /api/dictionaries/:id", { params: { id } });
  const conditions = createEntryConditions(() => dictionary);
  const query = () => ({ filter: null, search: conditions.search(), sort: conditions.sort() });

  const first = await readRootGroupWindow(id, query(), start);
  assert.deepEqual([first.items.length, first.total, first.searchSummary], [ROOT_GROUP_WINDOW_SIZE, 250, null]);
  assert.deepEqual(first.metrics.map(({ groupCount, derivedGroupCount, derivedCount }) => [groupCount, derivedGroupCount, derivedCount]),
    [[100, 1, 2], [100, 0, 0], [50, 1, 1]]);
  const { root, ...counts } = first.items[0];
  assert.equal(root.lemma, lemma(0));
  assert.deepEqual(counts, { derivedCount: 2, matchedDerivedCount: 2, rootMatches: true });
  const last = await readRootGroupWindow(id, query(), { cursor: first.cursor, offset: 200 });
  assert.deepEqual([last.cursor, last.items.length, last.metrics], [first.cursor, 50, []]);

  // Any group of the entry, or the one asked for.
  const locate = (target) => readRootGroupLocation(id, query(), { entryId: "d/both", rootId: "", near: 0, ...target });
  assert.partialDeepStrictEqual((await locate({})).location, { found: true, rootId: "r/0", groupIndex: 0, windowIndex: 0, windowOffset: 0 });
  const far = await locate({ near: 240 });
  assert.partialDeepStrictEqual(far.location, { found: true, rootId: "r/248", groupIndex: 248, windowIndex: 2, windowOffset: 200 });
  assert.deepEqual([far.cursor, far.items[48].root.id, far.metrics.length], [first.cursor, "r/248", 3]);
  assert.equal((await locate({ rootId: "r/248" })).location.rootId, "r/248");
  await invalidWindow(() => locate({ near: 240 }), result => { result.location.rootId = "r/0"; });
  await invalidWindow(() => locate({}), result => { result.location.groupIndex++; });
  await invalidWindow(() => readRootGroupWindow(id, query(), start), result => { result.items[0].matchedDerivedCount = -1; });

  const entries = await readRootGroupEntries(id, query(), "r/0");
  assert.deepEqual(entries.map((entry) => entry.id), ["d/both", "d/one"]);
  conditions.setText("derived one");
  const searched = await readRootGroupWindow(id, query(), start);
  assert.deepEqual([searched.total, searched.items[0].matchedDerivedCount, searched.items[0].rootMatches], [1, 1, false]);
  await invalidWindow(() => readRootGroupWindow(id, query(), start), result => { result.pageInfo.windowMetrics[0].groupCount++; });
  await invalidWindow(() => readRootGroupEntries(id, query(), "r/0"), result => { result.items[0].rootGroupMatch = null; },
    /^Error: Invalid derived entries/);
  const matching = await readRootGroupEntries(id, query(), "r/0");
  assert.deepEqual(matching.filter((entry) => entry.rootGroupMatch).map((entry) => entry.id), ["d/one"]);
  assert.equal((await locate({})).location.found, false);
  conditions.setText("");

  await request("POST /api/dictionaries/:id/entries", { params: { id }, body: { lemma: "new" } });
  assert.notEqual((await locate({})).cursor, first.cursor);
  await assert.rejects(readRootGroupWindow(id, query(), { cursor: first.cursor, offset: 200 }), { status: 409, code: "query_cursor_stale" });
}

module.exports = { checkListQueryApi, checkRootGroupQueryApi };
