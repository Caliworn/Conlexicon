import { required, searchHits } from "./test-assertions.mts";
import type { ApiRequest, EntryUpdate, FeatureSource, FeatureSummary } from "../lib/api-contract.mts";
import assert from "node:assert/strict";
import { AnalysisFeatureService } from "../lib/analysis-feature-service.mts";
import { normalizeDictionary } from "../lib/dictionary-model.mts";
import {
  FeatureResultQueryValidationError,
  featureResultViewIdentity,
  normalizeFeatureResultQuery,
} from "../lib/feature-result-query-model.mts";
import { FeatureResultSessionCache } from "../lib/feature-result-session-cache.mts";
import { estimateValueBytes } from "../lib/session-cache.mts";
import {
  buildIpaDistributionResult, ipaDistributionItemFeature, ipaDistributionRecordMatches,
} from "../lib/ipa-distribution-feature.mts";
import {
  buildMorphologyAnalysisResult,
  morphologyAnalysisItemFeature,
  morphologyAnalysisRecordMatches,
} from "../lib/morphology-analysis-feature.mts";
import { createSimpleIpaEngine, type PhonologyEngine } from "../lib/phonology-engine.mts";
import {
  createTempSqliteRepository,
  morphologyFormOverride,
  morphologyTableFixture,
  requireSqliteRuntime,
} from "./sqlite-check-utils.mts";

const SOURCE = {
  type: "ipaAutoCompare",
  version: 1,
  options: {},
} satisfies FeatureSource;
const DISTRIBUTION_SOURCE = {
  type: "ipaDistribution",
  version: 1,
  options: {},
} satisfies FeatureSource;
const MORPHOLOGY_SOURCE = {
  type: "morphologyAnalysis",
  version: 1,
  options: {},
} satisfies FeatureSource;
const nounMain = morphologyTableFixture("mtable-noun-main", {
  title: "Noun main", matchRules: [{ all: ["n"], none: [] }], columnLabels: ["", ""],
});
const nounExtra = morphologyTableFixture("mtable-noun-extra", { title: "Noun extra", matchRules: nounMain.matchRules });
const verbMain = morphologyTableFixture("mtable-verb-main", { title: "Verb main", matchRules: [{ all: ["v"], none: [] }] });
const unused = morphologyTableFixture("mtable-unused", { title: "Unused" });
const MORPHOLOGY_SLOTS = [
  { id: "mslot-noun", tables: [nounMain, nounExtra] },
  { id: "mslot-verb", tables: [verbMain] },
  { id: "mslot-unused", tables: [unused] },
];

function morphologyFixtureEntries() {
  return [
    {
      id: "entry-auto-noun",
      lemma: "alpha",
      tags: ["n"],
      morphologyMode: "auto",
      morphologyTables: [
        {
          tableId: nounMain.id,
          overrides: [
            morphologyFormOverride(nounMain, 0, 0, "alpha-one"),
            { rowId: nounMain.rows[0].id, columnId: nounMain.columns[1].id, kind: "absent" },
          ],
        },
        { tableId: verbMain.id, overrides: [morphologyFormOverride(verbMain, 0, 0, "dormant-alpha")] },
      ],
    },
    { id: "entry-auto-plain", lemma: "beta", tags: ["n"], morphologyMode: "auto", morphologyTables: [] },
    {
      id: "entry-manual-multi",
      lemma: "gamma",
      tags: ["v"],
      morphologyMode: "manual",
      morphologyTables: [
        { tableId: verbMain.id, overrides: [morphologyFormOverride(verbMain, 0, 0, "manual-gamma")] },
        { tableId: nounMain.id, overrides: [] },
        { tableId: nounExtra.id, overrides: [] },
      ],
    },
    { id: "entry-manual-empty", lemma: "delta", tags: [], morphologyMode: "manual", morphologyTables: [] },
    {
      id: "entry-auto-none", lemma: "epsilon", tags: ["x"], morphologyMode: "auto",
      morphologyTables: [{ tableId: unused.id, notes: "Dormant notes only", overrides: [] }],
    },
    { id: "entry-auto-noun-two", lemma: "zeta", tags: ["n"], morphologyMode: "auto", morphologyTables: [] },
  ] satisfies EntryUpdate[];
}

type FeatureRequest = Extract<ApiRequest<"POST /api/dictionaries/:id/analysis/features/query">["body"], { view: object }>;
type Options = Partial<Pick<FeatureRequest["view"], "search" | "sort" | "scope"> & FeatureRequest["page"]>;

function featureRequest(category: string, options: Options = {}) {
  return {
    source: SOURCE,
    view: {
      category,
      search: options.search || {
        text: "",
        fields: ["lemma", "pronunciation"],
        fuzzyFields: [],
      },
      sort: options.sort || "lemmaAsc",
    },
    page: {
      limit: options.limit || 2,
      cursor: options.cursor || "",
      ...(options.windowOffset === undefined ? {} : { windowOffset: options.windowOffset }),
    },
  };
}

function distributionRequest(category: string, value: string, options: Options = {}) {
  return {
    source: DISTRIBUTION_SOURCE,
    view: {
      category,
      value,
      search: options.search || {
        text: "",
        fields: ["lemma", "pronunciation"],
        fuzzyFields: [],
      },
      sort: options.sort || "lemmaAsc",
    },
    page: {
      limit: options.limit || 2,
      cursor: options.cursor || "",
      ...(options.windowOffset === undefined ? {} : { windowOffset: options.windowOffset }),
    },
  };
}

function morphologyRequest(category: string, value: string, options: Options = {}) {
  return {
    source: MORPHOLOGY_SOURCE,
    view: {
      category,
      value,
      ...(options.scope === undefined ? {} : { scope: options.scope }),
      search: options.search || {
        text: "",
        fields: ["lemma", "morphology"],
        fuzzyFields: [],
      },
      sort: options.sort || "lemmaAsc",
    },
    page: {
      limit: options.limit || 2,
      cursor: options.cursor || "",
      ...(options.windowOffset === undefined ? {} : { windowOffset: options.windowOffset }),
    },
  };
}

function summaryEntryCounts(response: { summary: FeatureSummary }, key: "views" | "outcomes") {
  assert.ok("views" in response.summary);
  return Object.fromEntries(response.summary[key].map((row) => [row.key, row.entryCount]));
}

function distributionCounts(response: { summary: FeatureSummary }, facet: "units" | "syllableCounts", countField: "occurrenceCount" | "entryCount" = "occurrenceCount") {
  assert.ok("distributions" in response.summary);
  return Object.fromEntries(
    response.summary.distributions[facet]
      .map((row) => [row.value, row[countField]]),
  );
}

async function checkQueryModel() {
  const normalized = normalizeFeatureResultQuery(featureRequest("strictMismatch"));
  assert.equal(normalized.source.type, "ipaAutoCompare");
  assert.equal(normalized.responseMode, "items");
  assert.equal(normalized.view.category, "strictMismatch");
  assert.equal(normalized.page.limit, 2);
  const distribution = normalizeFeatureResultQuery(distributionRequest("syllableCount", "02"));
  assert.equal(distribution.source.type, "ipaDistribution");
  assert.equal(distribution.responseMode, "items");
  assert.equal(distribution.view.category, "syllableCount");
  assert.equal(distribution.view.value, "2");
  assert.deepEqual(
    normalizeFeatureResultQuery({ source: SOURCE, responseMode: "summary" }),
    { source: SOURCE, responseMode: "summary" },
  );
  assert.deepEqual(
    normalizeFeatureResultQuery({ source: DISTRIBUTION_SOURCE, responseMode: "summary" }),
    { source: DISTRIBUTION_SOURCE, responseMode: "summary" },
  );
  assert.deepEqual(
    normalizeFeatureResultQuery({ source: MORPHOLOGY_SOURCE, responseMode: "summary" }),
    { source: MORPHOLOGY_SOURCE, responseMode: "summary" },
  );
  const morphologyTable = normalizeFeatureResultQuery(morphologyRequest("table", nounMain.id));
  assert.equal(morphologyTable.responseMode, "items");
  assert.equal(morphologyTable.view.category, "table");
  assert.equal(morphologyTable.view.value, nounMain.id);
  const morphologyOverrideTable = normalizeFeatureResultQuery(
    morphologyRequest("overrideTable", verbMain.id),
  );
  assert.equal(morphologyOverrideTable.responseMode, "items");
  assert.equal(morphologyOverrideTable.view.scope, "any");
  const inactiveOverrideTable = normalizeFeatureResultQuery(
    morphologyRequest("overrideTable", verbMain.id, { scope: "inactive" }),
  );
  assert.equal(inactiveOverrideTable.responseMode, "items");
  assert.equal(inactiveOverrideTable.view.scope, "inactive");
  assert.equal(featureResultViewIdentity(inactiveOverrideTable).scope, "inactive");
  assert.throws(
    () => normalizeFeatureResultQuery({ source: SOURCE, responseMode: "summary", page: { limit: 1 } }),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_summary_request",
  );
  assert.throws(
    () => normalizeFeatureResultQuery({ source: SOURCE, responseMode: "unknown" }),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_response_mode",
  );
  assert.throws(
    () => normalizeFeatureResultQuery({ ...featureRequest("match"), source: { ...SOURCE, version: 2 } }),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_source_version",
  );
  assert.throws(
    () => normalizeFeatureResultQuery({
      ...featureRequest("match"),
      source: { type: "unknownFeature", version: 1, options: {} },
    }),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "unsupported_feature_result_source",
  );
  assert.throws(
    () => normalizeFeatureResultQuery(featureRequest("unknown")),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_category",
  );
  assert.throws(
    () => normalizeFeatureResultQuery(distributionRequest("unit", "")),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_value",
  );
  assert.throws(
    () => normalizeFeatureResultQuery(distributionRequest("syllableCount", "1.5")),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_value",
  );
  assert.throws(
    () => normalizeFeatureResultQuery(morphologyRequest("assignment", "")),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_value",
  );
  assert.throws(
    () => normalizeFeatureResultQuery(morphologyRequest("mode", "auto", { scope: "active" })),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_value",
  );
  assert.throws(
    () => normalizeFeatureResultQuery(morphologyRequest("overrideTable", "mtable-noun-main", { scope: "stale" })),
    (error) => error instanceof FeatureResultQueryValidationError
      && error.code === "invalid_feature_result_value",
  );
}

async function checkIpaDistributionModel() {
  const result = await buildIpaDistributionResult([
    { id: "complex", pronunciation: "/ˈt͡sa-na/" },
    { id: "legacy-dot", pronunciation: "[a.ta]" },
  ], {
    syllable: {
      complexPhonemes: ["t͡s"],
      separator: "-",
    },
  }, { dictionaryEntryCount: 3 });
  assert.equal(result.summary.dictionaryEntryCount, 3);
  assert.equal(result.summary.ipaEntryCount, 2);
  assert.equal(result.summary.unitOccurrenceCount, 7);
  assert.equal(result.summary.syllableEntryCount, 2);
  assert.equal(result.summary.syllableOccurrenceCount, 4);
  assert.equal(result.summary.averageSyllablesPerIpaEntry, 2);
  assert.deepEqual(distributionCounts({ summary: result.summary }, "units"), {
    a: 4,
    t: 1,
    "t͡s": 1,
    n: 1,
  });
  assert.deepEqual(distributionCounts({ summary: result.summary }, "units", "entryCount"), {
    a: 2,
    t: 1,
    "t͡s": 1,
    n: 1,
  });
  assert.equal(required(result.recordsById.get("complex")).initial, "t͡s");
  assert.equal(required(result.recordsById.get("complex")).final, "a");
  assert.equal(required(result.recordsById.get("legacy-dot")).syllableCount, 2);

  const boundaries = await buildIpaDistributionResult([
    { id: "split", pronunciation: "/ˈa.i/" },
    { id: "word", pronunciation: "[t s]" },
    { id: "custom", pronunciation: "˥|˧" },
    { id: "intact", pronunciation: "ai.ts|˥˧" },
  ], { syllable: { vowels: ["a", "i", "ai"], complexPhonemes: ["ts"], separator: "|" } });
  assert.deepEqual(distributionCounts(boundaries, "units"), {
    a: 1, i: 1, t: 1, s: 1, "˥": 1, "˧": 1, ai: 1, ts: 1, "˥˧": 1,
  });
  assert.deepEqual(distributionCounts(boundaries, "syllableCounts", "entryCount"), { 2: 3, 3: 1 });
  for (const [id, first, last] of [["split", "a", "i"], ["word", "t", "s"], ["custom", "˥", "˧"]]) {
    const record = required(boundaries.recordsById.get(id));
    assert.equal(record.initial, first);
    assert.equal(record.final, last);
    assert.equal(ipaDistributionRecordMatches(record, "unit", first + last), false);
    assert.equal(ipaDistributionItemFeature(record, "unit", first).occurrenceCount, 1);
    assert.equal(ipaDistributionRecordMatches(boundaries.recordsById.get("intact"), "unit", first + last), true);
  }
}

async function checkMorphologyAnalysisModel() {
  const result = await buildMorphologyAnalysisResult({
    dictionary: {
      id: "dict-morphology-model",
      morphology: { slots: MORPHOLOGY_SLOTS },
    },
    entries: morphologyFixtureEntries().map((entry) => ({
      ...entry,
      morphologyTables: entry.morphologyTables.map(({ tableId, overrides }) => ({ tableId, overrideCellCount: overrides.length })),
    })),
  });
  assert.equal(result.summary.inputEntryCount, 6);
  assert.deepEqual(result.summary.assignment, {
    assignedEntryCount: 4,
    unassignedEntryCount: 2,
  });
  assert.deepEqual(result.summary.modes, [
    { mode: "auto", entryCount: 4, assignedEntryCount: 3, unassignedEntryCount: 1 },
    { mode: "manual", entryCount: 2, assignedEntryCount: 1, unassignedEntryCount: 1 },
  ]);
  assert.deepEqual(result.summary.tables, [
    { tableId: nounMain.id, slotId: "mslot-noun", title: nounMain.title, assignedEntryCount: 4 },
    { tableId: nounExtra.id, slotId: "mslot-noun", title: nounExtra.title, assignedEntryCount: 4 },
    { tableId: verbMain.id, slotId: "mslot-verb", title: verbMain.title, assignedEntryCount: 1 },
    { tableId: unused.id, slotId: "mslot-unused", title: unused.title, assignedEntryCount: 0 },
  ]);
  assert.deepEqual(result.summary.overrides, {
    entryCount: 2,
    storedCellCount: 4,
    activeEntryCount: 2,
    activeCellCount: 3,
    inactiveEntryCount: 1,
    inactiveCellCount: 1,
    topEntries: [
      {
        entryId: "entry-auto-noun",
        lemma: "alpha",
        storedCellCount: 3,
        activeCellCount: 2,
        inactiveCellCount: 1,
      },
      {
        entryId: "entry-manual-multi",
        lemma: "gamma",
        storedCellCount: 1,
        activeCellCount: 1,
        inactiveCellCount: 0,
      },
    ],
  });
  assert.deepEqual(
    result.summary.overrideTables.map((row) => ({
      tableId: row.tableId,
      entryCount: row.entryCount,
      activeEntryCount: row.activeEntryCount,
      activeCellCount: row.activeCellCount,
      inactiveEntryCount: row.inactiveEntryCount,
      inactiveCellCount: row.inactiveCellCount,
    })),
    [
      {
        tableId: "mtable-noun-main",
        entryCount: 1,
        activeEntryCount: 1,
        activeCellCount: 2,
        inactiveEntryCount: 0,
        inactiveCellCount: 0,
      },
      {
        tableId: "mtable-noun-extra",
        entryCount: 0,
        activeEntryCount: 0,
        activeCellCount: 0,
        inactiveEntryCount: 0,
        inactiveCellCount: 0,
      },
      {
        tableId: "mtable-verb-main",
        entryCount: 2,
        activeEntryCount: 1,
        activeCellCount: 1,
        inactiveEntryCount: 1,
        inactiveCellCount: 1,
      },
      {
        tableId: unused.id,
        entryCount: 0,
        activeEntryCount: 0,
        activeCellCount: 0,
        inactiveEntryCount: 0,
        inactiveCellCount: 0,
      },
    ],
  );
  const autoNoun = required(result.recordsById.get("entry-auto-noun"));
  assert.equal(morphologyAnalysisRecordMatches(autoNoun, {
    category: "overrideTable",
    value: verbMain.id,
    scope: "inactive",
  }), true);
  assert.equal(morphologyAnalysisRecordMatches(autoNoun, {
    category: "overrideTable",
    value: verbMain.id,
    scope: "active",
  }), false);
  assert.deepEqual(morphologyAnalysisItemFeature(autoNoun), {
    mode: "auto",
    assignedTableIds: [nounMain.id, nounExtra.id],
    activeOverrideCellCount: 2,
    inactiveOverrideCellCount: 1,
  });
  assert.equal(
    result.summary.overrides.storedCellCount,
    result.summary.overrides.activeCellCount + result.summary.overrides.inactiveCellCount,
  );
}

async function checkCache() {
  const cache = new FeatureResultSessionCache({
    maxSessionsPerDictionary: 1,
    maxBytes: 1024,
    estimateBytes: () => 100,
  });
  let builds = 0;
  const { promise: pendingBuild, resolve: resolveBuild } = Promise.withResolvers<void>();
  const options = {
    descriptor: { dictionaryId: "dict-cache", generation: 1, source: SOURCE },
    build: async () => {
      builds += 1;
      await pendingBuild;
      return { recordsById: new Map<string, never>() };
    },
  };
  const first = cache.getOrCreate(options);
  const second = cache.getOrCreate(options);
  resolveBuild();
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(builds, 1, "concurrent requests should share one build");
  assert.equal(firstResult.cacheStatus, "miss");
  assert.equal(secondResult.cacheStatus, "in_flight");
  const third = await cache.getOrCreate(options);
  assert.equal(third.cacheStatus, "hit");

  await cache.getOrCreate({
    descriptor: { ...options.descriptor, generation: 2 },
    build: () => ({ recordsById: new Map<string, never>() }),
  });
  assert.equal(cache.stats().sessionCount, 1, "per-dictionary session limit should evict the oldest result");
}

async function checkViewBudget() {
  let time = 0;
  let estimates = 0;
  const cache = new FeatureResultSessionCache({
    idleTtlMs: 100, now: () => time,
    estimateBytes(session) { estimates++; return estimateValueBytes(session); },
  });
  const load = (dictionaryId: string) => cache.getOrCreate({
    descriptor: { dictionaryId, generation: 1 }, build: () => ({ recordsById: new Map<string, never>() }),
  });
  const checkBytes = () => {
    let total = 0;
    for (const session of cache.sessions.values()) {
      const actual = estimateValueBytes(session);
      assert.equal(session.estimatedBytes, actual, "stored orderings count toward their base session");
      total += actual;
    }
    assert.equal(cache.stats().estimatedBytes, total);
    assert.ok(total <= cache.maxBytes);
    return total;
  };
  const { session } = await load("first");
  const base = checkBytes();
  const view = { orderedIds: ["one", "two"] };
  cache.setView(session, "A", view);
  const added = checkBytes() - base;
  assert.ok(added > 0);
  Object.assign(cache, { maxBytes: base + 2 * added });
  cache.setView(session, "B", structuredClone(view));
  assert.equal(cache.getView(session, "A"), view);
  cache.setView(session, "C", structuredClone(view));
  assert.equal(cache.getView(session, "B"), null, "the oldest ordering yields to a more recent one");
  assert.equal(checkBytes(), cache.maxBytes);
  cache.setView(session, "C", { orderedIds: [] });
  assert.ok(checkBytes() < cache.maxBytes, "replacement releases the old ordering");
  cache.setView(session, "big", { orderedIds: ["x".repeat(cache.maxBytes)] });
  assert.equal(cache.getView(session, "big"), null);
  assert.equal(cache.getView(session, "A"), view, "an oversized view leaves usable orderings intact");
  assert.equal(estimates, 1, "view changes and hits do not rescan the base session");

  Object.assign(cache, { maxBytes: 32 * 1024 * 1024 });
  for (let i = 0; i < 13; i++) cache.setView(session, String(i), structuredClone(view));
  assert.equal(session.viewCache.size, 12);
  assert.equal(cache.getView(session, "0"), null);
  checkBytes();
  const next = (await load("second")).session;
  Object.assign(cache, { maxBytes: checkBytes() });
  cache.setView(next, "A", structuredClone(view));
  assert.equal(cache.stats().sessionCount, 1, "growth evicts an older session when the global budget is full");
  cache.setView(session, "late", view);
  assert.equal(checkBytes(), next.estimatedBytes);
  time = 101;
  assert.equal(cache.stats().estimatedBytes, 0, "expiry releases all the session's views");

  const pending = load("pending");
  cache.clear();
  cache.setView((await pending).session, "late", view);
  assert.equal(checkBytes(), 0, "a build started before clear cannot reclaim the budget");
}

async function checkRepositoryIntegration() {
  requireSqliteRuntime("feature result session integration check");
  const { repository, cleanup } = await createTempSqliteRepository("conlexicon-feature-result-");
  try {
    const dictionary = normalizeDictionary({
      id: "dict-feature-result",
      name: "Feature result",
      language: "Test",
      settings: {
        search: {
          fields: {
            lemma: { enabled: true, fuzzy: false },
            pronunciation: { enabled: true, fuzzy: false },
          },
        },
      },
      entries: [
        { id: "entry-exact", lemma: "ata", pronunciation: "/ˈa.ta/" },
        { id: "entry-normalized", lemma: "ata", pronunciation: "[a.ta]" },
        { id: "entry-mismatch", lemma: "ata", pronunciation: "/a.da/" },
        { id: "entry-unavailable", lemma: "", pronunciation: "/x/" },
        { id: "entry-failed", lemma: "fail", pronunciation: "/f/" },
        { id: "entry-no-ipa", lemma: "silent", pronunciation: "" },
      ],
    });
    await repository.importDictionarySnapshot(dictionary);

    const simpleEngine = createSimpleIpaEngine();
    let generateCalls = 0;
    const engine: PhonologyEngine = {
      ...simpleEngine,
      async generate(input) {
        generateCalls += 1;
        if (input?.input?.orthography === "fail") {
          throw Object.assign(new Error("fixture failure"), { code: "fixture_failure" });
        }
        return simpleEngine.generate(input);
      },
    };
    const service = new AnalysisFeatureService({ repository, engine });
    const generation = repository.querySessionGeneration(dictionary.id);
    const context = repository.dictionaryQueryContext(dictionary.id);
    const distributionDescriptor = service.sessionDescriptor(
      context,
      generation,
      DISTRIBUTION_SOURCE,
    );
    const autoCompareDescriptor = service.sessionDescriptor(context, generation, SOURCE);
    assert.equal(Object.hasOwn(distributionDescriptor, "engine"), false);
    assert.equal(Object.hasOwn(autoCompareDescriptor, "engine"), true);
    const mappingOnlyDescriptor = service.sessionDescriptor({
      ...context,
      settings: {
        ...dictionary.settings,
        ipa: {
          ...dictionary.settings.ipa,
          mappings: [{ from: "x", to: "y", before: "", after: "" }],
        },
      },
    }, generation, DISTRIBUTION_SOURCE);
    assert.equal(mappingOnlyDescriptor.settingsDigest, distributionDescriptor.settingsDigest);
    const separatorDescriptor = service.sessionDescriptor({
      ...context,
      settings: {
        ...dictionary.settings,
        ipa: {
          ...dictionary.settings.ipa,
          syllable: {
            ...dictionary.settings.ipa.syllable,
            separator: "-",
          },
        },
      },
    }, generation, DISTRIBUTION_SOURCE);
    assert.notEqual(separatorDescriptor.settingsDigest, distributionDescriptor.settingsDigest);
    let orderedViewCalls = 0;
    let entrySummaryCalls = 0;
    const orderedAnalysisFeatureEntryIds = repository.orderedAnalysisFeatureEntryIds.bind(repository);
    const analysisFeatureEntrySummaries = repository.analysisFeatureEntrySummaries.bind(repository);
    repository.orderedAnalysisFeatureEntryIds = (...args) => {
      orderedViewCalls += 1;
      return orderedAnalysisFeatureEntryIds(...args);
    };
    repository.analysisFeatureEntrySummaries = (...args) => {
      entrySummaryCalls += 1;
      return analysisFeatureEntrySummaries(...args);
    };

    const summary = await service.query(dictionary.id, {
      source: SOURCE,
      responseMode: "summary",
    });
    assert.equal(Object.hasOwn(summary, "items"), false);
    assert.equal(Object.hasOwn(summary, "pageInfo"), false);
    assert.equal(Object.hasOwn(summary.diagnostics, "viewCache"), false);
    assert.equal(orderedViewCalls, 0, "summary mode must not build an ordered result view");
    assert.equal(entrySummaryCalls, 0, "summary mode must not read entry summaries");
    assert.equal(generateCalls, 5);
    assert.ok("views" in summary.summary);
    assert.equal(summary.summary.inputEntryCount, 5);
    assert.deepEqual(summaryEntryCounts(summary, "views"), {
      match: 1,
      looseMismatch: 1,
      strictMismatch: 2,
    });

    const summaryBytes = service.sessionCache.stats().estimatedBytes;
    const strict = await service.query(dictionary.id, featureRequest("strictMismatch", { limit: 1 }));
    assert.ok("items" in strict);
    assert.equal(strict.items.length, 1);
    assert.equal(strict.pageInfo.total, 2);
    assert.equal(strict.pageInfo.hasMore, true);
    assert.ok("outcome" in strict.items[0].feature);
    assert.equal(strict.items[0].feature.outcome, "normalizedOnlyMatch");
    assert.ok(strict.items[0].entry.id);
    assert.equal(Object.hasOwn(strict, "entryIds"), false);
    assert.deepEqual(summaryEntryCounts(strict, "outcomes"), {
      exactMatch: 1,
      normalizedOnlyMatch: 1,
      mismatch: 1,
      unavailable: 1,
      failed: 1,
    });
    assert.deepEqual(summaryEntryCounts(strict, "views"), {
      match: 1,
      looseMismatch: 1,
      strictMismatch: 2,
    });
    const strictBytes = service.sessionCache.stats().estimatedBytes;
    assert.ok(strictBytes > summaryBytes, "the analysis ordering is charged to its session");
    assert.equal(generateCalls, 5, "item query must reuse the summary request's base feature session");
    assert.equal(orderedViewCalls, 1);
    assert.equal(entrySummaryCalls, 1);

    const strictNext = await service.query(dictionary.id, featureRequest("strictMismatch", {
      limit: 1,
      cursor: strict.pageInfo.nextCursor,
    }));
    assert.ok("items" in strictNext);
    assert.equal(strictNext.diagnostics.viewCache, "hit");
    assert.equal(service.sessionCache.stats().estimatedBytes, strictBytes);
    assert.ok("outcome" in strictNext.items[0].feature);
    assert.equal(strictNext.items[0].feature.outcome, "mismatch");
    assert.equal(generateCalls, 5, "paging must reuse the base feature session");

    const loose = await service.query(dictionary.id, featureRequest("looseMismatch"));
    assert.ok("items" in loose);
    assert.deepEqual(loose.items.map((item) => item.entry.id), ["entry-mismatch"]);
    assert.equal(generateCalls, 5, "category changes must not rerun the engine");

    const searched = await service.query(dictionary.id, featureRequest("strictMismatch", {
      search: { text: "a.da", fields: ["pronunciation"], fuzzyFields: [] },
    }));
    assert.ok("items" in searched);
    assert.deepEqual(searched.items.map((item) => item.entry.id), ["entry-mismatch"]);
    assert.equal(searchHits(searched.items[0].entry)[0].field, "pronunciation");
    assert.deepEqual(searched.searchSummary, {
      matchedEntryCount: 1,
      fields: [{ field: "pronunciation", matching: "strict", entryCount: 1 }],
    }, "feature search counts must be intersected with the feature candidate set");
    assert.equal(generateCalls, 5, "search changes must not rerun the engine");

    const located = await service.location(dictionary.id, {
      ...featureRequest("strictMismatch", { limit: 1 }),
      entryId: "entry-normalized",
    });
    assert.equal(located.location.found, true);
    assert.equal(located.location.windowIndex, 0);
    assert.equal(located.items[0].entry.id, "entry-normalized");

    await assert.rejects(
      service.query(dictionary.id, featureRequest("match", {
        limit: 1,
        cursor: strict.pageInfo.nextCursor,
      })),
      { code: "query_cursor_stale" },
    );

    const orderedCallsBeforeDistributionSummary = orderedViewCalls;
    const summaryCallsBeforeDistributionSummary = entrySummaryCalls;
    const distributionSummary = await service.query(dictionary.id, {
      source: DISTRIBUTION_SOURCE,
      responseMode: "summary",
    });
    assert.equal(generateCalls, 5, "IPA distribution must not invoke the phonology engine");
    assert.equal(orderedViewCalls, orderedCallsBeforeDistributionSummary);
    assert.equal(entrySummaryCalls, summaryCallsBeforeDistributionSummary);
    assert.ok("distributions" in distributionSummary.summary);
    assert.equal(distributionSummary.summary.dictionaryEntryCount, 6);
    assert.equal(distributionSummary.summary.ipaEntryCount, 5);
    assert.equal(distributionSummary.summary.unitOccurrenceCount, 11);
    assert.equal(distributionSummary.summary.syllableEntryCount, 5);
    assert.equal(distributionSummary.summary.syllableOccurrenceCount, 8);
    assert.equal(distributionSummary.summary.averageSyllablesPerIpaEntry, 1.6);
    assert.deepEqual(distributionCounts(distributionSummary, "units"), {
      a: 6,
      d: 1,
      f: 1,
      t: 2,
      x: 1,
    });
    assert.deepEqual(distributionCounts(distributionSummary, "units", "entryCount"), {
      a: 3,
      d: 1,
      f: 1,
      t: 2,
      x: 1,
    });
    assert.deepEqual(distributionCounts(distributionSummary, "syllableCounts"), {
      1: 2,
      2: 3,
    });
    const warmDistributionSummary = await service.query(dictionary.id, {
      source: DISTRIBUTION_SOURCE,
      responseMode: "summary",
    });
    assert.equal(warmDistributionSummary.diagnostics.cache, "hit");
    assert.equal(generateCalls, 5);

    const unitA = await service.query(dictionary.id, distributionRequest("unit", "a"));
    assert.ok("items" in unitA);
    assert.equal(unitA.pageInfo.total, 3);
    assert.equal(unitA.items.length, 2);
    assert.ok(unitA.items.every((item) => "occurrenceCount" in item.feature && item.feature.occurrenceCount === 2));
    assert.ok(unitA.items.every((item) => "category" in item.feature && item.feature.category === "unit"));
    const unitANext = await service.query(dictionary.id, distributionRequest("unit", "a", {
      cursor: unitA.pageInfo.nextCursor,
    }));
    assert.ok("items" in unitANext);
    assert.equal(unitANext.items.length, 1);
    assert.ok("value" in unitANext.items[0].feature);
    assert.equal(unitANext.items[0].feature.value, "a");

    const searchedSyllables = await service.query(dictionary.id, distributionRequest("syllableCount", "2", {
      search: { text: "a.da", fields: ["pronunciation"], fuzzyFields: [] },
    }));
    assert.ok("items" in searchedSyllables);
    assert.deepEqual(searchedSyllables.items.map((item) => item.entry.id), ["entry-mismatch"]);
    const locatedUnit = await service.location(dictionary.id, {
      ...distributionRequest("unit", "a", { limit: 1 }),
      entryId: "entry-mismatch",
    });
    assert.equal(locatedUnit.location.found, true);
    assert.equal(locatedUnit.items[0].entry.id, "entry-mismatch");
    assert.equal(generateCalls, 5, "IPA distribution views must reuse their own session without engine work");

    const saved = await repository.getEntry(dictionary.id, "entry-exact");
    await repository.saveEntry(dictionary.id, { ...saved, pronunciation: "/a.da/" });
    const afterSave = await service.query(dictionary.id, featureRequest("match"));
    assert.equal(generateCalls, 10, "dictionary writes must invalidate the base feature session");
    assert.equal(summaryEntryCounts(afterSave, "views").match, 0);
    const distributionAfterSave = await service.query(dictionary.id, {
      source: DISTRIBUTION_SOURCE,
      responseMode: "summary",
    });
    assert.equal(distributionAfterSave.diagnostics.cache, "miss");
    assert.equal(distributionCounts(distributionAfterSave, "units").t, 1);
    assert.equal(distributionCounts(distributionAfterSave, "units").d, 2);
    assert.equal(generateCalls, 10, "distribution rebuilds after writes must remain engine-independent");

    const morphologyDictionary = normalizeDictionary({
      id: "dict-morphology-feature",
      name: "Morphology feature",
      language: "Test",
      settings: {
        search: {
          fields: {
            lemma: { enabled: true, fuzzy: false },
            tags: { enabled: true, fuzzy: false },
            morphology: { enabled: true, fuzzy: false },
          },
        },
      },
      morphology: { slots: MORPHOLOGY_SLOTS },
      entries: morphologyFixtureEntries(),
    });
    await repository.importDictionarySnapshot(morphologyDictionary);
    let morphologyInputCalls = 0;
    const morphologyAnalysisFeatureInput = repository.morphologyAnalysisFeatureInput.bind(repository);
    repository.morphologyAnalysisFeatureInput = (...args) => {
      morphologyInputCalls += 1;
      return morphologyAnalysisFeatureInput(...args);
    };
    const morphologyGeneration = repository.querySessionGeneration(morphologyDictionary.id);
    const morphologyDescriptor = service.sessionDescriptor(
      repository.dictionaryQueryContext(morphologyDictionary.id),
      morphologyGeneration,
      MORPHOLOGY_SOURCE,
    );
    assert.equal(Object.hasOwn(morphologyDescriptor, "engine"), false);
    assert.equal(Object.hasOwn(morphologyDescriptor, "settingsDigest"), false);

    const orderedCallsBeforeMorphologySummary = orderedViewCalls;
    const summaryCallsBeforeMorphologySummary = entrySummaryCalls;
    const morphologySummary = await service.query(morphologyDictionary.id, {
      source: MORPHOLOGY_SOURCE,
      responseMode: "summary",
    });
    assert.equal(morphologyInputCalls, 1);
    assert.equal(generateCalls, 10, "morphology analysis must not invoke the phonology engine");
    assert.equal(orderedViewCalls, orderedCallsBeforeMorphologySummary);
    assert.equal(entrySummaryCalls, summaryCallsBeforeMorphologySummary);
    assert.ok("assignment" in morphologySummary.summary);
    assert.equal(morphologySummary.summary.inputEntryCount, 6);
    assert.deepEqual(morphologySummary.summary.assignment, {
      assignedEntryCount: 4,
      unassignedEntryCount: 2,
    });
    assert.equal(morphologySummary.summary.overrides.storedCellCount, 4);
    assert.equal(Object.hasOwn(morphologySummary, "items"), false);

    const nounTable = await service.query(
      morphologyDictionary.id,
      morphologyRequest("table", nounMain.id),
    );
    assert.ok("items" in nounTable);
    assert.deepEqual(nounTable.items.map((item) => item.entry.id), [
      "entry-auto-noun",
      "entry-auto-plain",
    ]);
    assert.equal(nounTable.pageInfo.total, 4);
    assert.deepEqual(nounTable.items[0].feature, {
      mode: "auto",
      assignedTableIds: [nounMain.id, nounExtra.id],
      activeOverrideCellCount: 2,
      inactiveOverrideCellCount: 1,
    });
    assert.deepEqual(Object.keys(nounTable.items[0].feature), [
      "mode",
      "assignedTableIds",
      "activeOverrideCellCount",
      "inactiveOverrideCellCount",
    ]);

    const inactiveVerbOverride = await service.query(
      morphologyDictionary.id,
      morphologyRequest("overrideTable", verbMain.id, { scope: "inactive" }),
    );
    assert.ok("items" in inactiveVerbOverride);
    assert.deepEqual(
      inactiveVerbOverride.items.map((item) => item.entry.id),
      ["entry-auto-noun"],
    );
    const searchedVerbTable = await service.query(
      morphologyDictionary.id,
      morphologyRequest("table", verbMain.id, {
        search: { text: "v", fields: ["tags"], fuzzyFields: [] },
      }),
    );
    assert.ok("items" in searchedVerbTable);
    assert.deepEqual(
      searchedVerbTable.items.map((item) => item.entry.id),
      ["entry-manual-multi"],
    );
    assert.deepEqual(searchedVerbTable.searchSummary, {
      matchedEntryCount: 1,
      fields: [{ field: "tags", matching: "strict", entryCount: 1 }],
    });
    const locatedMorphology = await service.location(morphologyDictionary.id, {
      ...morphologyRequest("table", nounMain.id, { limit: 2 }),
      entryId: "entry-auto-noun-two",
    });
    assert.equal(locatedMorphology.location.found, true);
    assert.equal(locatedMorphology.location.windowIndex, 1);
    assert.equal(locatedMorphology.items[1].entry.id, "entry-auto-noun-two");
    assert.equal(morphologyInputCalls, 1, "morphology views must reuse the base feature session");

    await assert.rejects(
      service.query(
        morphologyDictionary.id,
        morphologyRequest("table", "mtable-missing"),
      ),
      { code: "invalid_feature_result_value" },
    );
    await assert.rejects(
      service.query(
        morphologyDictionary.id,
        morphologyRequest("overrideTable", "mtable-missing"),
      ),
      { code: "invalid_feature_result_value" },
    );

    const changedMorphologyEntry = await repository.getEntry(
      morphologyDictionary.id,
      "entry-auto-noun-two",
    );
    await repository.saveEntry(morphologyDictionary.id, {
      ...changedMorphologyEntry,
      tags: ["x"],
    });
    const morphologyAfterSave = await service.query(morphologyDictionary.id, {
      source: MORPHOLOGY_SOURCE,
      responseMode: "summary",
    });
    assert.equal(morphologyInputCalls, 2);
    assert.ok("assignment" in morphologyAfterSave.summary);
    assert.equal(morphologyAfterSave.summary.assignment.assignedEntryCount, 3);
    assert.equal(generateCalls, 10);
  } finally {
    repository.close();
    await cleanup();
  }
}

async function main() {
  await checkQueryModel();
  await checkIpaDistributionModel();
  await checkMorphologyAnalysisModel();
  await checkCache();
  await checkViewBudget();
  await checkRepositoryIntegration();
  console.log("Feature result session checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
