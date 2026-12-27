import type { ApiRequest, EntryUpdate, QualityIssue, SourceBinding } from "../lib/api-contract.mts";
import { record, required } from "./test-assertions.mts";
import type { SqliteDictionaryRepository as Repository } from "../lib/sqlite-dictionary-repository.mts";
import assert from "node:assert/strict";
import { routeIO } from "./http-test-utils.mts";
import { normalizeDictionary } from "../lib/dictionary-model.mts";
import * as qualityModel from "../lib/quality-model.mts";
import {
  QualityQueryValidationError,
  normalizeQualityLocationQuery,
  normalizeQualityQuery,
} from "../lib/quality-query-model.mts";
import { QualityResultService } from "../lib/quality-result-service.mts";
import {
  createTempSqliteRepository,
  requireSqliteRuntime,
} from "./sqlite-check-utils.mts";

type Body = ApiRequest<"POST /api/dictionaries/:id/quality/query">["body"];
type Issues = Extract<Body, { view: { itemKind: "issue" } }>;
type Entries = Extract<Body, { view: { itemKind: "entry" } }>;

const SOURCE = { type: "dictionaryQuality", version: 1, options: {} } as const;
const DICTIONARY_ID = "dict-quality-result-session";

function completeEntry(id: string, options: EntryUpdate & { sources?: SourceBinding["expectedSources"] } = {}) {
  return {
    id,
    lemma: options.lemma ?? id,
    pronunciation: options.pronunciation ?? "/a/",
    tags: options.tags ?? ["n"],
    definitions: options.definitions ?? [{ id: `def-${id}`, meaning: "meaning" }],
    etymology: { sources: options.sources ?? [] },
  };
}

function qualityDictionary() {
  return normalizeDictionary({
    id: DICTIONARY_ID,
    name: "Quality result session",
    entries: [
      {
        id: "entry-empty",
        lemma: "",
        pronunciation: "",
        tags: [],
        definitions: [],
      },
      completeEntry("entry-duplicate-a", { lemma: "Same" }),
      completeEntry("entry-duplicate-b", { lemma: "same" }),
      completeEntry("entry-mixed", {
        lemma: "mixed",
        pronunciation: "/ˈaˈb/",
        tags: ["x".repeat(25)],
        definitions: [{ id: "def-mixed", meaning: "meaning" }],
        sources: [{ entryId: "", text: "missing-root" }],
      }),
      completeEntry("entry-near-tag-a", { tags: ["proper noun"] }),
      completeEntry("entry-near-tag-b", { tags: ["proper-noun"] }),
      completeEntry("cycle-a", { sources: [{ entryId: "cycle-b", text: "cycle-b" }] }),
      completeEntry("cycle-b", { sources: [{ entryId: "cycle-a", text: "cycle-a" }] }),
      completeEntry("cycle-upstream", { sources: [{ entryId: "cycle-a", text: "cycle-a" }] }),
      completeEntry("entry-clean"),
    ],
  });
}

function stableProjection(issues: readonly Omit<QualityIssue, "id">[]) {
  return issues.map(({ code, severity, module, entryId, params }) => ({ code, severity, module, entryId, params }));
}

function issueRequest(selector: Issues["view"]["selector"] = { group: "all" }, page: Issues["page"] = { limit: 200 }): Issues {
  return { source: SOURCE, responseMode: "items", view: { itemKind: "issue", selector }, page };
}

function entryRequest(selector: Entries["view"]["selector"] = { group: "all" }, options: Partial<Pick<Entries["view"], "search" | "sort">> & { page?: Entries["page"] } = {}): Entries {
  return {
    source: SOURCE,
    responseMode: "items",
    view: {
      itemKind: "entry",
      selector,
      search: options.search || { text: "", fields: ["lemma"], fuzzyFields: [] },
      sort: options.sort || "lemmaAsc",
    },
    page: options.page || { limit: 200 },
  };
}

async function assertApiError(promise: Promise<unknown>, status: number, code: string, label: string) {
  await assert.rejects(promise, { status, code }, label);
}

function assertValidationCode(callback: () => unknown, code: string) {
  assert.throws(callback, (error) => error instanceof QualityQueryValidationError && error.code === code, code);
}

async function callApi(repository: Repository, service: QualityResultService, urlPath: string, body: unknown) {
  return routeIO("POST", JSON.stringify(body)).run({ repository, qualityResultService: service }, urlPath);
}

async function issues(service: QualityResultService, request: Issues) {
  const result = await service.query(DICTIONARY_ID, request);
  assert.ok("items" in result && result.view.itemKind === "issue");
  assert.ok(result.items.every(item => "issue" in item));
  return { ...result, items: result.items };
}

async function entries(service: QualityResultService, request: Entries) {
  const result = await service.query(DICTIONARY_ID, request);
  assert.ok("items" in result && result.view.itemKind === "entry");
  assert.ok(result.items.every(item => "issues" in item));
  return { ...result, items: result.items };
}

function checkQueryModel() {
  assert.deepEqual(normalizeQualityQuery({ source: SOURCE, responseMode: "summary" }), {
    source: SOURCE,
    responseMode: "summary",
  });
  assertValidationCode(() => normalizeQualityQuery({ source: { type: "other", version: 1 } }), "unsupported_quality_source");
  assertValidationCode(() => normalizeQualityQuery({ source: { ...SOURCE, version: 2 } }), "invalid_quality_source_version");
  assertValidationCode(
    () => normalizeQualityQuery({ source: { ...SOURCE, options: { locale: "en" } } }),
    "invalid_quality_source_options",
  );
  assertValidationCode(
    () => normalizeQualityQuery({ source: SOURCE, responseMode: "summary", view: {} }),
    "invalid_quality_summary_request",
  );
  assertValidationCode(() => normalizeQualityQuery({ source: SOURCE, view: { itemKind: "tag" } }), "invalid_quality_item_kind");
  assertValidationCode(
    () => normalizeQualityQuery(issueRequest({ group: "all", value: "high" })),
    "invalid_quality_selector",
  );
  assertValidationCode(() => normalizeQualityQuery(issueRequest({ group: "severity", value: "urgent" })), "invalid_quality_selector");
  assertValidationCode(() => normalizeQualityQuery(issueRequest({ group: "module", value: "high" })), "invalid_quality_selector");
  assertValidationCode(
    () => normalizeQualityQuery({ ...issueRequest(), view: { itemKind: "issue", sort: "lemmaAsc" } }),
    "invalid_quality_issue_view",
  );
  assertValidationCode(
    () => normalizeQualityLocationQuery({ ...issueRequest(), entryId: "entry-empty" }),
    "invalid_quality_item_kind",
  );
  assertValidationCode(() => normalizeQualityLocationQuery(entryRequest()), "invalid_quality_location_entry_id");
  const normalized = normalizeQualityQuery(issueRequest());
  assert.ok("view" in normalized);
  assert.deepEqual(normalized.view, { itemKind: "issue", selector: { group: "all" } });
}

async function checkService(repository: Repository) {
  const dictionary = qualityDictionary();
  await repository.importDictionarySnapshot(dictionary);
  // Reference result from the exported entries, independent of the minimal input reader.
  const snapshot = await repository.getDictionarySnapshot(DICTIONARY_ID);
  const snapshotEntries = snapshot.entries;
  const referenceIssues = qualityModel.buildQualityIssues(snapshotEntries.map((entry) => ({
    id: entry.id,
    lemma: entry.lemma,
    pronunciation: entry.pronunciation,
    tags: entry.tags,
    definitions: entry.definitions,
    sources: entry.etymology.sources,
  })), { tagRegistry: snapshot.tagRegistry });
  const report = {
    issues: referenceIssues,
    summary: qualityModel.buildQualitySummary(referenceIssues, snapshotEntries.length),
  };

  // The service reads only the minimal quality input, never a full snapshot.
  const counts = { input: 0, context: 0 };
  const originalInput = repository.qualityInputRecords.bind(repository);
  const originalContext = repository.dictionaryQueryContext.bind(repository);
  repository.qualityInputRecords = (id) => {
    counts.input += 1;
    return originalInput(id);
  };
  repository.dictionaryQueryContext = (id) => {
    counts.context += 1;
    return originalContext(id);
  };
  repository.exportDictionarySnapshot = () => assert.fail("quality results must not read the dictionary snapshot");
  repository.getDictionarySnapshot = () => assert.fail("quality results must not read the dictionary snapshot");

  const service = new QualityResultService({ repository });
  const summary = await service.query(DICTIONARY_ID, { source: SOURCE, responseMode: "summary" });
  assert.equal(summary.diagnostics.cache, "miss");
  assert.equal(counts.context, 0, "summary requests must not load the dictionary query context");
  assert.deepEqual(summary.summary, report.summary);
  assert.equal(Object.hasOwn(summary, "items"), false);

  const summaryBytes = service.sessionCache.stats().estimatedBytes;
  const allIssues = await issues(service, issueRequest());
  assert.equal(allIssues.diagnostics.cache, "hit");
  assert.ok(service.sessionCache.stats().estimatedBytes > summaryBytes, "issue indexes count against the budget");
  assert.deepEqual(stableProjection(allIssues.items.map((item) => item.issue)), stableProjection(report.issues));
  const issueIds = allIssues.items.map((item) => item.issue.id);
  assert.equal(new Set(issueIds).size, issueIds.length, "issue ids are unique within one result");
  assert.deepEqual(
    Object.keys(allIssues.items[0].issue).sort(),
    ["code", "entryId", "id", "module", "params", "severity"],
    "issue DTOs carry only stable fields",
  );
  const globalItem = required(allIssues.items.find((item) => item.issue.code === "near_duplicate_tags"));
  assert.equal(globalItem.entry, null);
  assert.equal(required(allIssues.items.find((item) => item.issue.entryId === "entry-mixed")?.entry).lemma, "mixed");
  assert.deepEqual(
    required(allIssues.items.find((item) => item.issue.code === "source_cycle" && item.issue.entryId === "cycle-upstream")).issue.params,
    { cycleEntryIds: ["cycle-a", "cycle-b", "cycle-a"], cycleLemmas: ["cycle-a", "cycle-b", "cycle-a"] },
  );

  const repeated = await issues(new QualityResultService({ repository }), issueRequest());
  assert.deepEqual(repeated.items.map((item) => item.issue.id), issueIds, "issue ids are deterministic");

  const highIssues = await issues(service, issueRequest({ group: "severity", value: "high" }));
  assert.equal(highIssues.pageInfo.total, required(report.summary.severities.find((row) => row.key === "high")).issueCount);
  assert.equal(highIssues.items.every((item) => item.issue.severity === "high"), true);

  // Entry windows count unique affected entries, include members of global
  // issues and attach only issues matching the selector.
  const issueBytes = service.sessionCache.stats().estimatedBytes;
  const tagEntries = await entries(service, entryRequest({ group: "module", value: "tags" }));
  assert.ok(service.sessionCache.stats().estimatedBytes > issueBytes, "affected-entry IDs count against the budget");
  assert.equal(tagEntries.pageInfo.total, required(report.summary.modules.find((row) => row.key === "tags")).entryCount);
  const nearTagEntry = required(tagEntries.items.find((item) => item.entry.id === "entry-near-tag-a"));
  assert.deepEqual(nearTagEntry.issues.map((issue) => issue.code), ["near_duplicate_tags"]);
  assert.equal(tagEntries.items.every((item) => item.issues.every((issue) => issue.module === "tags")), true);
  const allEntries = await entries(service, entryRequest());
  assert.equal(allEntries.pageInfo.total, report.summary.affectedEntryCount);
  assert.equal(allEntries.items.some((item) => item.entry.id === "entry-clean"), false);
  const descendingEntries = await entries(service, entryRequest({ group: "all" }, { sort: "lemmaDesc" }));
  assert.equal(allEntries.items[0].entry.id, "entry-empty");
  assert.equal(required(descendingEntries.items.at(-1)).entry.id, "entry-empty", "entry windows apply the requested sort");
  const searched = await entries(service, entryRequest({ group: "all" }, {
    search: { text: "cycle", fields: ["lemma"], fuzzyFields: [] },
  }));
  assert.deepEqual(searched.items.map((item) => item.entry.id).sort(), ["cycle-a", "cycle-b", "cycle-upstream"]);
  assert.ok(searched.searchSummary);

  const firstPage = await issues(service, issueRequest({ group: "all" }, { limit: 2 }));
  assert.equal(firstPage.items.length, 2);
  assert.equal(firstPage.pageInfo.hasMore, true);
  const secondPage = await issues(service, issueRequest({ group: "all" }, { limit: 2, cursor: firstPage.pageInfo.nextCursor }));
  assert.deepEqual(secondPage.items.map((item) => item.issue.id), issueIds.slice(2, 4));
  await assertApiError(
    service.query(DICTIONARY_ID, issueRequest({ group: "severity", value: "low" }, { limit: 2, cursor: firstPage.pageInfo.nextCursor })),
    409,
    "query_cursor_stale",
    "cursors are bound to their view",
  );

  const located = await service.location(DICTIONARY_ID, {
    ...entryRequest({ group: "all" }, { page: { limit: 2 } }),
    entryId: "cycle-upstream",
  });
  assert.equal(located.location.found, true);
  assert.equal(located.items.some((item) => item.entry.id === "cycle-upstream"), true);
  assert.equal(located.location.windowOffset % 2, 0);
  const missing = await service.location(DICTIONARY_ID, { ...entryRequest(), entryId: "entry-clean" });
  assert.equal(missing.location.found, false);
  assert.deepEqual(missing.items, []);

  assert.equal(counts.input, 2, "every view of one generation shares one rule run (the second build is the fresh service)");

  // Saves invalidate the session and its cursors; the next request rebuilds.
  await repository.patchEntries(DICTIONARY_ID, [{ id: "entry-mixed", patch: { pronunciation: "/ˈab/" } }]);
  await assertApiError(
    service.query(DICTIONARY_ID, issueRequest({ group: "all" }, { limit: 2, cursor: firstPage.pageInfo.nextCursor })),
    409,
    "query_cursor_stale",
    "cursors from an older generation are stale",
  );
  const rebuilt = await service.query(DICTIONARY_ID, { source: SOURCE, responseMode: "summary" });
  assert.equal(counts.input, 3, "the first request after a save rebuilds the session once");
  assert.notEqual(rebuilt.generation, summary.generation);
  assert.equal(rebuilt.summary.issueCount, report.summary.issueCount - 1);

  const api = await callApi(repository, service, `/api/dictionaries/${DICTIONARY_ID}/quality/query`, entryRequest({ group: "module", value: "tags" }));
  assert.equal(api.handled, true);
  assert.equal(api.statusCode, 200);
  assert.equal(api.raw.includes("relatedEntryIds"), false, "HTTP responses do not carry related entry ID arrays");
  const apiLocation = await callApi(repository, service, `/api/dictionaries/${DICTIONARY_ID}/quality/location`, {
    ...entryRequest(),
    entryId: "entry-empty",
  });
  assert.equal(record(record(apiLocation.body).location).found, true);
  await assertApiError(
    service.query(DICTIONARY_ID, issueRequest({ group: "module", value: "network" }, { limit: 0 })),
    400,
    "invalid_entry_query_limit",
    "page limits are validated at the boundary",
  );
  await assertApiError(
    service.query("dict-quality-missing", { source: SOURCE, responseMode: "summary" }),
    404,
    "dictionary_not_found",
    "unknown dictionaries are rejected before any database is opened",
  );
}

async function main() {
  requireSqliteRuntime("quality result session check");
  checkQueryModel();
  const { repository, cleanup } = await createTempSqliteRepository("conlexicon-quality-result-");
  try {
    await checkService(repository);
  } finally {
    await cleanup();
  }
  console.log("Quality result session checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
