#!/usr/bin/env node
import type { DictionaryExport, ListedEntry, WindowResponse } from "../lib/api-contract.mts";
import { required, searchHits } from "./test-assertions.mts";
import type { DatabaseSync } from "node:sqlite";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import assert from "node:assert/strict";

import { normalizeDictionary } from "../lib/dictionary-model.mts";
import * as entrySearchModel from "../lib/entry-search-model.mts";
import * as morphologyModel from "../lib/morphology-model.mts";
import * as searchNormalizationModel from "../lib/search-normalization-model.mts";
import * as tagModel from "../lib/tag-model.mts";
import { compareEntriesInListOrder } from "./root-groups-reference.mts";
import {
  createTempSqliteRepository,
  morphologyTableFixture,
  observePreparedSql,
  requireSqliteRuntime,
} from "./sqlite-check-utils.mts";

const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";

type Query = Record<string, unknown> & { sort?: string; limit?: number };

function splitList(value: unknown) {
  return String(value || "")
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

// Saved examples reference corpus items; the shared matcher reads their text
// the way entry DTOs carry it.
function entriesWithExampleContents(dictionary: DictionaryExport) {
  const contents = new Map((dictionary.corpus?.items || []).map((item) => [item.id, item.content]));
  return (dictionary.entries || []).map((entry) => ({
    ...entry,
    definitions: (entry.definitions || []).map((definition) => ({
      ...definition,
      examples: (definition.examples || []).map((example) => ({ ...example, content: contents.get(required(example.itemId)) || "" })),
    })),
  }));
}

function expectedEntryIds(dictionary: DictionaryExport, query: Query = {}) {
  const searchRuntime = entrySearchModel.searchSettingsQueryOptions(dictionary.settings?.search);
  const searchFields = entrySearchModel.normalizeSearchFields(query.fields || query.searchFields);
  const fuzzyFields = entrySearchModel.normalizeFuzzyFields(query.fuzzyFields);
  const normalizedQuery = searchRuntime.normalizeText(query.q || query.query);
  const tags = splitList(query.tags).map(searchNormalizationModel.normalizeStructuralKey);
  return entriesWithExampleContents(dictionary)
    .filter((entry) => {
      if (normalizedQuery && !entrySearchModel.entryMatchesSearchText(entry, dictionary, query.q || query.query, {
        fields: searchFields,
        fuzzyFields,
        normalizeText: searchRuntime.normalizeText,
      })) {
        return false;
      }
      const parts = tagModel.entryParts(entry, dictionary.tagRegistry);
      if (query.part) {
        if (query.part === NO_PART_FILTER_VALUE ? parts.length : !parts.some((part) => (
          searchNormalizationModel.normalizeStructuralKey(part)
            === searchNormalizationModel.normalizeStructuralKey(query.part)
        ))) {
          return false;
        }
      }
      if (tags.length) {
        const entryTags = new Set((entry.tags || []).map(searchNormalizationModel.normalizeStructuralKey));
        const matches = tags.map((tag) => entryTags.has(tag));
        if (query.tagMode === "all" ? matches.some((match) => !match) : !matches.some(Boolean)) {
          return false;
        }
      }
      return true;
    })
    .sort(compareEntriesInListOrder(query.sort || "lemmaAsc"))
    .map((entry) => entry.id);
}

async function queryWithoutSnapshot(repository: Repository, dictionaryId: string, query: Query): Promise<WindowResponse<ListedEntry>> {
  const original = repository.exportDictionarySnapshot;
  repository.exportDictionarySnapshot = () => {
    throw new Error(`Expected direct SQL query, but ${JSON.stringify(query)} requested a full dictionary snapshot.`);
  };
  try {
    return await repository.queryEntries(dictionaryId, query);
  } finally {
    repository.exportDictionarySnapshot = original;
  }
}

async function assertDirectQuery(repository: Repository, dictionary: DictionaryExport, query: Query, expected = expectedEntryIds(dictionary, query)) {
  const result = await queryWithoutSnapshot(repository, dictionary.id, query);
  const limit = query.limit || 100;
  assert.deepEqual(
    result.items.map((entry) => entry.id),
    expected.slice(0, limit),
    `direct SQL result differs from shared matcher: ${JSON.stringify(query)}`,
  );
  assert.ok(result.pageInfo.windowCursor, "windowed entry queries should always expose a random-access cursor");
  if (query.q) {
    result.items.forEach((entry) => assert.equal(Array.isArray(entry.searchHits), true));
  }
  return result;
}

async function assertTwoPages(repository: Repository, dictionary: DictionaryExport, query: Query) {
  const ids = expectedEntryIds(dictionary, query);
  assert.equal(ids.length, 3, "the fixture has three matches for a two-item page");
  const first = await assertDirectQuery(repository, dictionary, query, ids);
  assert.equal(first.pageInfo.total, ids.length);
  assert.equal(first.pageInfo.hasMore, true, `${query.q} must advertise a second page`);
  assert.ok(first.pageInfo.nextCursor, "a non-final page must provide a continuation");
  const second = await assertDirectQuery(repository, dictionary, {
    ...query, cursor: first.pageInfo.nextCursor,
  }, ids.slice(query.limit));
  assert.equal(second.pageInfo.hasMore, false);
  assert.deepEqual([...first.items, ...second.items].map(entry => entry.id), ids,
    "the two pages must cover every match once, in the expected order");
  return { first, ids };
}

function searchConsistencyDictionary() {
  return normalizeDictionary({
    id: "dict-entry-search-consistency",
    name: "Entry Search Consistency",
    // Examples are linked corpus items; search reads their text.
    corpus: {
      items: [
        { id: "corpus-example-token", content: "ExampleToken" },
        { id: "corpus-example-left", content: "f" },
        { id: "corpus-example-right", content: "ar" },
        { id: "corpus-example-phrase", content: "Example Phrase Inside Value" },
      ],
    },
    tagRegistry: [
      { tag: "n", partOfSpeech: true },
      { tag: "v", partOfSpeech: true },
      { tag: "internal-tag", partOfSpeech: false, displayLabel: "DisplayTagToken" },
    ],
    morphology: {
      slots: [
        {
          id: "mslot-upper-tag",
          name: "Upper tag",
          tables: [morphologyTableFixture("mtable-upper-tag", {
            title: "Upper forms",
            matchRules: [{ all: ["N"], none: [] }],
            sources: [["{}-MorphToken"]],
          })],
        },
        { id: "mslot-lower-tag", tables: [morphologyTableFixture("mtable-lower-tag", { matchRules: [{ all: ["n"], none: [] }] })] },
      ],
    },
    entries: [
      {
        id: "entry-alpha-root",
        lemma: "AlphaRoot",
        pronunciation: "PronunciationToken",
        tags: ["n", "RawTagToken", "internal-tag"],
        definitions: [{
          id: "def-alpha-root",
          meaning: "CommonToken DefinitionToken",
          examples: [{ itemId: "corpus-example-token" }],
          note: "DefinitionNoteToken",
        }],
        notes: "EntryNoteToken",
        etymology: {
          sources: [{ entryId: "", text: "ProtoSourceToken" }],
          description: "EtymologyDescriptionToken",
        },
        morphologyMode: "manual",
        morphologyTables: [{
          tableId: "mtable-lower-tag",
          notes: "MorphologyTableNoteToken",
        }],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "entry-beta-derived",
        lemma: "BetaDerived",
        tags: ["v"],
        definitions: [{ id: "def-beta-derived", meaning: "CommonToken DerivedDefinition" }],
        etymology: { sources: [{ entryId: "entry-alpha-root", text: "AlphaRoot" }] },
        createdAt: "2026-01-02T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        id: "entry-gamma-untagged",
        lemma: "GammaUntagged",
        definitions: [{ id: "def-gamma-untagged", meaning: "CommonToken UntaggedDefinition" }],
        createdAt: "2026-01-03T00:00:00.000Z",
        updatedAt: "2026-01-03T00:00:00.000Z",
      },
      {
        id: "entry-separate-search-values",
        lemma: "SeparateSearchValues",
        tags: ["TagLeftMarker", "TagRightMarker"],
        definitions: [
          { id: "def-separate-left", meaning: "DefinitionLeftMarker", examples: [{ itemId: "corpus-example-left" }], note: "NoteLeftMarker" },
          { id: "def-separate-right", meaning: "DefinitionRightMarker", examples: [{ itemId: "corpus-example-right" }], note: "NoteRightMarker" },
          { id: "def-single-phrase", meaning: "Phrase Inside Value", examples: [{ itemId: "corpus-example-phrase" }] },
        ],
        notes: "EntryNoteMarker",
        etymology: {
          sources: [{ entryId: "", text: "SourceRightMarker" }],
          description: "EtymologyLeftMarker",
        },
      },
      { id: "entry-unicode", lemma: "ČapToken", definitions: [] },
      { id: "entry-pua-one", lemma: "\uE000PrivateToken", definitions: [] },
      { id: "entry-pua-two", lemma: "\uE001PrivateToken", definitions: [] },
      { id: "entry-composed", lemma: "CaféToken", definitions: [] },
      { id: "entry-final-sigma", lemma: "ςToken", definitions: [] },
      { id: "entry-sharp-s", lemma: "StraßeToken", definitions: [] },
      { id: "entry-dotless-i", lemma: "IstanbulToken", definitions: [] },
      { id: "entry-dotted-i", lemma: "İzmirToken", definitions: [] },
      { id: "entry-upper-tag", lemma: "UpperTag", tags: ["N"], definitions: [{ id: "def-upper-tag", meaning: "StructuralToken" }] },
      { id: "entry-lower-tag", lemma: "LowerTag", tags: ["n"], definitions: [{ id: "def-lower-tag", meaning: "StructuralToken" }] },
    ],
  });
}

async function checkBatchedRebuild(repository: Repository) {
  const id = "dict-rebuild-windows";
  const length = 1031;
  const items = Array.from({ length }, (_, i) => ({
    id: `item-${i}`, group: ["a", i % 2 ? "\ud800" : "\ufffd", ""][i % 3], content: `Example-${i}`,
  }));
  const entries = items.map((item, i) => ({
    id: `entry-${i}`, lemma: `Token-${i}`, tags: ["N"],
    definitions: [{ id: `def-${i}`, examples: [{ itemId: item.id }] }],
  }));
  const source = { id, entries, corpus: { items }, morphology: searchConsistencyDictionary().morphology };
  const batches: number[] = [];
  const original = repository.entriesFromRows;
  repository.entriesFromRows = function (db, rows) {
    batches.push(rows.length);
    return original.call(this, db, rows);
  };
  function checkReads() {
    assert.equal(batches.reduce((a, b) => a + b, 0), length, "static and generated search share one detail read");
    assert.ok(Math.max(...batches) <= 500, "a rebuild must release earlier detail batches on large dictionaries");
    batches.length = 0;
  }
  try {
    await repository.importDictionarySnapshot(source);
    checkReads();
    const db = repository.openDictionaryDatabase(id);
    // The second group has two JS spellings that bind to the same UTF-8 text.
    const positions = db.prepare("SELECT position FROM corpus_items ORDER BY rowid").all();
    assert.deepEqual(positions.map(row => row.position), items.map((_, i) => Math.floor(i / 3)));
    const values = () => ({
      examples: db.prepare("SELECT raw_value, normalized_value FROM entry_search_values WHERE field = 'examples' ORDER BY rowid").all(),
      forms: db.prepare("SELECT raw_value, normalized_value FROM entry_morphology_search_values ORDER BY rowid").all(),
    });
    const initial = values();
    assert.deepEqual(initial.examples.map(row => row.raw_value), items.map(item => item.content));
    assert.deepEqual(initial.forms.map(row => row.raw_value), entries.map(entry => `${entry.lemma}-MorphToken`));

    // Different report rows can request the same summary. Exercise both the
    // detail and hit batch boundaries and keep the original request order.
    const ids = Array.from({ length: 5001 }, (_, index) => entries[index % 2].id);
    const repeated = repository.analysisFeatureEntrySummaries(id, ids, {
      search: { text: "Example-", fields: ["examples"], fuzzyFields: [] },
    });
    assert.deepEqual(repeated.map(row => row.id), ids);
    assert.deepEqual(repeated[0].tags, ["N"]);
    assert.equal(required(repeated.at(-1)).definitionPreviews.length, 1);
    assert.deepEqual(searchHits(required(repeated.at(-1))).map(row => row.value), ["Example-0"]);

    // The trigger fires in the last, partial batch. Earlier writes and the new
    // normalization settings must roll back together.
    const settings = { search: entrySearchModel.normalizeEntrySearchSettings({ normalization: { caseFolding: true } }) };
    db.exec(`CREATE TEMP TRIGGER fail_last_batch BEFORE INSERT ON entry_morphology_search_values
      WHEN NEW.entry_id = 'entry-1030' BEGIN SELECT RAISE(ABORT, 'late failure'); END`);
    try {
      await assert.rejects(repository.updateSettings(id, settings), /late failure/);
    } finally {
      db.exec("DROP TRIGGER fail_last_batch");
    }
    assert.deepEqual(values(), initial);
    batches.length = 0;
    await repository.updateSettings(id, settings);
    checkReads();
    const after = values();
    assert.deepEqual(after.examples.map(row => row.normalized_value), initial.examples.map(row => String(row.raw_value).toLowerCase()));
    assert.deepEqual(after.forms.map(row => row.normalized_value), initial.forms.map(row => String(row.raw_value).toLowerCase()));
  } finally {
    repository.entriesFromRows = original;
  }
}

async function checkProjectionOrder<T>(db: DatabaseSync, order: RegExp, query: () => Promise<T>) {
  const statements: string[] = [];
  const restore = observePreparedSql(db, sql => {
    if (/\bFROM matched_entries\b/i.test(sql)) statements.push(sql);
  });
  try {
    const result = await query();
    assert.equal(statements.length, 1, "one projection query should supply all matched entries");
    assert.match(statements[0], order, "entry results follow list order, root searches leave ordering to the topology");
    return result;
  } finally {
    restore();
  }
}

async function main() {
  requireSqliteRuntime("entry-search consistency check");
  const context = await createTempSqliteRepository("conlexicon-entry-search-consistency-");
  try {
    const source = searchConsistencyDictionary();
    await context.repository.importDictionarySnapshot(source, { overwrite: true });
    let dictionary = await context.repository.exportDictionary(source.id);
    const repository = context.repository;
    const db = repository.openDictionaryDatabase(dictionary.id);

    const alphaRoot = required(entriesWithExampleContents(dictionary).find((entry) => entry.id === "entry-alpha-root"));
    const alphaSearchRecords = entrySearchModel.entrySearchValueRecords(alphaRoot, dictionary);
    assert.deepEqual(
      alphaSearchRecords.find((record) => record.field === "definitions"),
      {
        field: "definitions",
        value: "CommonToken DefinitionToken",
        sourceType: "definition",
        sourceId: "def-alpha-root",
        sourcePosition: 0,
        valueType: "meaning",
      },
      "definition search values must retain a stable definition locator",
    );
    const tagPosition = required(alphaSearchRecords.find((record) => record.value === "internal-tag")).sourcePosition;
    assert.deepEqual(
      alphaSearchRecords.filter((record) => record.field === "tags" && record.sourcePosition === tagPosition),
      [
        {
          field: "tags",
          value: "internal-tag",
          sourceType: "tag",
          sourceId: "",
          sourcePosition: tagPosition,
          valueType: "raw",
        },
        {
          field: "tags",
          value: "DisplayTagToken",
          sourceType: "tag",
          sourceId: "",
          sourcePosition: tagPosition,
          valueType: "display",
        },
      ],
      "raw and displayed tag values must share the same tag locator",
    );
    assert.deepEqual(
      entrySearchModel.entrySearchFieldValues(alphaRoot, dictionary).definitions,
      alphaSearchRecords.filter((record) => record.field === "definitions").map((record) => record.value),
      "the current matcher must consume the shared per-value record projection",
    );
    assert.deepEqual(
      alphaSearchRecords.find((record) => record.value === "MorphologyTableNoteToken"),
      {
        field: "notes",
        value: "MorphologyTableNoteToken",
        sourceType: "morphologyTable",
        sourceId: "mtable-lower-tag",
        sourcePosition: 0,
        valueType: "note",
      },
      "entry morphology-table notes participate in the shared notes projection",
    );

    await assertDirectQuery(repository, dictionary, { fields: "lemma", fuzzyFields: "lemma", limit: 2 });
    await checkProjectionOrder(db, /ORDER BY e\.sort_key ASC/i,
      () => assertDirectQuery(repository, dictionary, { q: "AlphaRoot", fields: "lemma" }));
    await assertDirectQuery(repository, dictionary, { q: "PronunciationToken", fields: "pronunciation" });
    await assertDirectQuery(repository, dictionary, { q: "RawTagToken", fields: "tags" });
    await assertDirectQuery(repository, dictionary, { q: "DisplayTagToken", fields: "tags" });
    const definitionHitResult = await assertDirectQuery(repository, dictionary, { q: "DefinitionToken", fields: "definitions" });
    assert.deepEqual(definitionHitResult.searchSummary, {
      matchedEntryCount: 1,
      fields: [{ field: "definitions", matching: "strict", entryCount: 1 }],
    });
    assert.deepEqual(definitionHitResult.items[0].searchHits, [{
      field: "definitions",
      value: "CommonToken DefinitionToken",
      sourceType: "definition",
      sourceId: "def-alpha-root",
      sourcePosition: 0,
      valueType: "meaning",
    }]);
    const morphologyHitResult = await assertDirectQuery(
      repository,
      dictionary,
      { q: "UpperTag-MorphToken", fields: "morphology" },
      ["entry-upper-tag"],
    );
    assert.deepEqual(morphologyHitResult.items[0].searchHits, [{
      field: "morphology",
      value: "UpperTag-MorphToken",
      sourceType: "morphology",
      sourceId: "mtable-upper-tag",
      sourcePosition: 0,
      valueType: "generated",
    }]);
    const dual = await assertDirectQuery(repository, dictionary, {
      q: "UpperTag", fields: "lemma,morphology",
    }, ["entry-upper-tag"]);
    assert.deepEqual(dual.searchSummary, {
      matchedEntryCount: 1,
      fields: [
        { field: "lemma", matching: "strict", entryCount: 1 },
        { field: "morphology", matching: "strict", entryCount: 1 },
      ],
    }, "a static value and a generated form contribute one field each for the same entry");
    assert.deepEqual(required(dual.items[0].searchHits).map(row => row.field), ["lemma", "morphology"]);
    const selected = repository.orderedAnalysisFeatureEntryIds(dictionary.id, ["entry-upper-tag"], {
      search: { text: "Token", fields: ["examples", "morphology"], fuzzyFields: [] },
    });
    assert.deepEqual(selected.orderedIds, ["entry-upper-tag"]);
    assert.deepEqual(required(selected.searchSummary).fields.map(field => field.entryCount), [0, 1],
      "feature field counts cover only candidates, even when other entries match the query");
    await assertDirectQuery(
      repository,
      dictionary,
      { q: "UpperTag-MorphToken", fields: "definitions,morphology" },
      ["entry-upper-tag"],
    );
    await assertDirectQuery(
      repository,
      dictionary,
      { q: "DefinitionToken", fields: "definitions,morphology" },
      ["entry-alpha-root"],
    );
    const mixedFieldSummary = await assertDirectQuery(repository, dictionary, {
      q: "CommonToken",
      fields: "lemma,definitions",
      fuzzyFields: "lemma",
    });
    assert.deepEqual(mixedFieldSummary.searchSummary, {
      matchedEntryCount: 3,
      fields: [
        { field: "definitions", matching: "strict", entryCount: 3 },
        { field: "lemma", matching: "fuzzy", entryCount: 0 },
      ],
    }, "search summaries should include enabled zero-count fields and omit disabled fields");
    await assertDirectQuery(repository, dictionary, { q: "ExampleToken", fields: "examples" });
    await assertDirectQuery(repository, dictionary, { q: "EntryNoteToken", fields: "notes" });
    await assertDirectQuery(repository, dictionary, { q: "DefinitionNoteToken", fields: "notes" });
    const morphologyNoteResult = await assertDirectQuery(
      repository,
      dictionary,
      { q: "MorphologyTableNoteToken", fields: "notes" },
      ["entry-alpha-root"],
    );
    assert.deepEqual(morphologyNoteResult.items[0].searchHits, [{
      field: "notes",
      value: "MorphologyTableNoteToken",
      sourceType: "morphologyTable",
      sourceId: "mtable-lower-tag",
      sourcePosition: 0,
      valueType: "note",
    }]);
    await assertDirectQuery(repository, dictionary, { q: "EtymologyDescriptionToken", fields: "etymology" });
    await assertDirectQuery(repository, dictionary, { q: "ProtoSourceToken", fields: "etymology" });
    await assertDirectQuery(repository, dictionary, { q: "Phrase Inside Value", fields: "definitions" }, ["entry-separate-search-values"]);
    await assertDirectQuery(repository, dictionary, { q: "Example Phrase Inside Value", fields: "examples" }, ["entry-separate-search-values"]);

    await assertDirectQuery(repository, dictionary, { q: "DefinitionLeftMarker DefinitionRightMarker", fields: "definitions" }, []);
    await assertDirectQuery(repository, dictionary, { q: "TagLeftMarker TagRightMarker", fields: "tags" }, []);
    await assertDirectQuery(repository, dictionary, { q: "EntryNoteMarker NoteLeftMarker", fields: "notes" }, []);
    await assertDirectQuery(repository, dictionary, { q: "EtymologyLeftMarker SourceRightMarker", fields: "etymology" }, []);
    await assertDirectQuery(repository, dictionary, {
      q: "far",
      fields: "examples",
      fuzzyFields: "examples",
    }, []);
    const fuzzyMorphologyResult = await assertDirectQuery(repository, dictionary, {
      q: "MorphTkn",
      fields: "morphology",
      fuzzyFields: "morphology",
    }, ["entry-upper-tag"]);
    assert.equal(required(fuzzyMorphologyResult.items[0].searchHits)[0].sourceId, "mtable-upper-tag");
    await assertDirectQuery(repository, dictionary, {
      q: "DefTkn",
      fields: "definitions,morphology",
      fuzzyFields: "definitions",
    }, ["entry-alpha-root"]);
    const derivedRootSearch = await checkProjectionOrder(db, /ORDER BY entry_id ASC/i,
      () => repository.queryRootGroups(dictionary.id, {
        q: "DerivedDefinition", fields: "definitions", limit: 100,
      }));
    assert.deepEqual(derivedRootSearch.items.map((group) => group.root.id), ["entry-alpha-root"]);
    assert.equal(derivedRootSearch.items[0].rootMatches, false);
    assert.equal(derivedRootSearch.items[0].matchedDerivedCount, 1);
    assert.deepEqual(derivedRootSearch.pageInfo.windowMetrics, [{
      groupCount: 1,
      derivedCount: 1,
      derivedGroupCount: 1,
      matchedGroupCount: 1,
      matchedGroupDerivedCount: 1,
    }], "a group shown for its derived match alone counts as one the search expands");
    const rootOnlySearch = await repository.queryRootGroups(dictionary.id, {
      q: derivedRootSearch.items[0].root.lemma,
      fields: "lemma",
      limit: 100,
    });
    const rootOnlyGroup = required(rootOnlySearch.items.find((group) => group.root.id === "entry-alpha-root"));
    assert.equal(rootOnlyGroup.rootMatches, true);
    // A search expands only the groups with a matching derived entry, so the
    // list must not reserve room for the derived entries of the others.
    assert.deepEqual(
      rootOnlySearch.pageInfo.windowMetrics.map((metric) => [metric.matchedGroupCount, metric.matchedGroupDerivedCount]),
      [[
        rootOnlySearch.items.filter((group) => group.matchedDerivedCount).length,
        rootOnlySearch.items.reduce((total, group) => total + (group.matchedDerivedCount ? group.derivedCount : 0), 0),
      ]],
    );
    assert.equal(
      rootOnlySearch.pageInfo.windowMetrics[0].derivedCount,
      rootOnlySearch.items.reduce((total, group) => total + group.derivedCount, 0),
    );
    // The overview cuts the same groups into segments by their roots' sort keys.
    for (const search of [derivedRootSearch, rootOnlySearch]) {
      const query = search === derivedRootSearch
        ? { q: "DerivedDefinition", fields: "definitions" }
        : { q: derivedRootSearch.items[0].root.lemma, fields: "lemma" };
      const overview = await repository.getRootGroupQueryOverview(dictionary.id, query);
      assert.equal(overview.total, search.pageInfo.total);
      assert.deepEqual(
        overview.buckets.flatMap((bucket) => Array<string>(bucket.count).fill(bucket.key)),
        search.items.map((group) => String.fromCodePoint(required(group.root.lemma.trim().toLowerCase().codePointAt(0)))),
        "root-group segments follow the roots' own first sort unit",
      );
      (["derivedCount", "derivedGroupCount", "matchedGroupCount", "matchedGroupDerivedCount"] as const).forEach((field) => {
        assert.equal(
          overview.buckets.reduce((total, bucket) => total + bucket[field], 0),
          search.pageInfo.windowMetrics.reduce((total, metric) => total + metric[field], 0),
          `searched root-group segments and windows should agree on ${field}`,
        );
      });
    }
    assert.deepEqual(derivedRootSearch.searchSummary, {
      matchedEntryCount: 1,
      fields: [{ field: "definitions", matching: "strict", entryCount: 1 }],
    }, "root mode should count direct matching entries rather than visible root groups");
    const fuzzyMorphologyRootSearch = await repository.queryRootGroups(dictionary.id, {
      q: "MorphTkn",
      fields: "morphology",
      fuzzyFields: "morphology",
      limit: 100,
    });
    assert.deepEqual(fuzzyMorphologyRootSearch.items.map((group) => group.root.id), ["entry-upper-tag"]);
    const fuzzySummaryResult = await assertDirectQuery(repository, dictionary, {
      q: "DefTkn",
      fields: "definitions",
      fuzzyFields: "definitions",
    }, ["entry-alpha-root"]);
    assert.equal(fuzzySummaryResult.items[0].definitionPreviews[0].meaning, "CommonToken DefinitionToken");
    await assertDirectQuery(repository, dictionary, {
      q: "StrctrlTkn",
      fields: "definitions",
      fuzzyFields: "definitions",
      tags: "N",
    }, ["entry-upper-tag"]);
    const fuzzyPageQuery = {
      q: "CmonTkn",
      fields: "definitions",
      fuzzyFields: "definitions",
      limit: 2,
    };
    await assertTwoPages(repository, dictionary, fuzzyPageQuery);

    await assertDirectQuery(repository, dictionary, { q: "CommonToken", fields: "definitions", part: "n" });
    await assertDirectQuery(repository, dictionary, { q: "CommonToken", fields: "definitions", tags: "RawTagToken" });
    await assertDirectQuery(repository, dictionary, { q: "CommonToken", fields: "definitions", part: NO_PART_FILTER_VALUE });
    await assertDirectQuery(repository, dictionary, { q: "StructuralToken", fields: "definitions", tags: "N" }, ["entry-upper-tag"]);
    await assertDirectQuery(repository, dictionary, { q: "StructuralToken", fields: "definitions", tags: "n" }, ["entry-lower-tag"]);
    await assertDirectQuery(repository, dictionary, { q: "StructuralToken", fields: "definitions", part: "n" }, ["entry-lower-tag"]);
    await assertDirectQuery(repository, dictionary, { q: "StructuralToken", fields: "definitions", part: "N" }, []);
    const resolver = morphologyModel.createMorphologyResolver(dictionary.morphology);
    assert.deepEqual(
      resolver.entryTableIds(required(dictionary.entries.find((entry) => entry.id === "entry-upper-tag"))),
      ["mtable-upper-tag"],
      "automatic morphology must match uppercase structural tags exactly",
    );
    assert.deepEqual(
      resolver.entryTableIds(required(dictionary.entries.find((entry) => entry.id === "entry-lower-tag"))),
      ["mtable-lower-tag"],
      "automatic morphology must match lowercase structural tags exactly",
    );
    const summaryResult = await assertDirectQuery(repository, dictionary, {
      q: "DefinitionToken",
      fields: "definitions",
    });
    assert.equal(summaryResult.items[0]?.definitionPreviews[0]?.meaning, "CommonToken DefinitionToken");

    const pagedQuery = { q: "CommonToken", fields: "definitions", limit: 2 };
    const { first: firstPage, ids: strictResultIds } = await assertTwoPages(repository, dictionary, pagedQuery);
    const firstWindowAgain = await assertDirectQuery(repository, dictionary, {
      ...pagedQuery,
      cursor: firstPage.pageInfo.windowCursor,
      windowOffset: 0,
    });
    assert.deepEqual(
      firstWindowAgain.items.map((entry) => entry.id),
      firstPage.items.map((entry) => entry.id),
      "the dedicated window cursor should support random access independently of nextCursor",
    );
    const strictLocatedId = required(strictResultIds.at(-1));
    const strictLocated = await repository.locateEntryQueryWindow(dictionary.id, strictLocatedId, pagedQuery);
    assert.equal(strictLocated.location.found, true);
    assert.equal(strictLocated.location.resultIndex, strictResultIds.length - 1);
    assert.ok(
      strictLocated.items.some((entry) => entry.id === strictLocatedId),
      "strict SQL location should return the window containing the target",
    );

    await assertDirectQuery(repository, dictionary, { q: "ČAPTOKEN", fields: "lemma" }, []);
    await assertDirectQuery(repository, dictionary, { q: "\uE000PrivateToken", fields: "lemma" });
    await assertDirectQuery(repository, dictionary, { q: "\uE001PrivateToken", fields: "lemma" });
    await assertDirectQuery(repository, dictionary, { q: "Cafe\u0301Token", fields: "lemma" }, []);
    await assertDirectQuery(repository, dictionary, { q: "ΣTOKEN", fields: "lemma" }, []);
    await assertDirectQuery(repository, dictionary, { q: "STRASSETOKEN", fields: "lemma" }, []);
    await assertDirectQuery(repository, dictionary, { q: "STRAẞETOKEN", fields: "lemma" }, []);
    await assertDirectQuery(repository, dictionary, { q: "istanbultoken", fields: "lemma" }, []);
    await assertDirectQuery(repository, dictionary, { q: "izmirtoken", fields: "lemma" }, []);

    await repository.updateSettings(dictionary.id, {
      ...dictionary.settings,
      search: {
        ...required(dictionary.settings.search),
        normalization: {
          unicodeNormalization: "nfc",
          caseFolding: true,
          customRules: [
            { canonical: "t", variants: ["\uE000"] },
            { canonical: "x", variants: ["alpha"] },
            { canonical: "y", variants: ["x"] },
          ],
        },
      },
    });
    dictionary = await repository.exportDictionary(dictionary.id);
    await assertDirectQuery(repository, dictionary, { q: "ČAPTOKEN", fields: "lemma" }, ["entry-unicode"]);
    await assertDirectQuery(repository, dictionary, { q: "Cafe\u0301Token", fields: "lemma" }, ["entry-composed"]);
    await assertDirectQuery(repository, dictionary, { q: "ΣTOKEN", fields: "lemma" }, ["entry-final-sigma"]);
    await assertDirectQuery(repository, dictionary, { q: "STRASSETOKEN", fields: "lemma" }, ["entry-sharp-s"]);
    await assertDirectQuery(repository, dictionary, { q: "tPrivateToken", fields: "lemma" }, ["entry-pua-one"]);
    await assertDirectQuery(repository, dictionary, { q: "AlphaRoot", fields: "lemma" }, ["entry-alpha-root"]);
    await assertDirectQuery(repository, dictionary, { q: "UPPERTAG-MORPHTOKEN", fields: "morphology" }, ["entry-upper-tag"]);
    await assertDirectQuery(repository, dictionary, {
      q: "STRSSTKN",
      fields: "lemma",
      fuzzyFields: "lemma",
    }, ["entry-sharp-s"]);
    await checkBatchedRebuild(repository);
    console.log("Entry-search S4 strict and fuzzy static/morphology projection checks passed.");
  } finally {
    await context.cleanup();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
