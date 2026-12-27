import { apiError } from "./api-error.mts";
import type { ApiRequest } from "./api-contract.mts";
import { AnalysisQueryValidationError, normalizeAnalysisQuery } from "./analysis-query-model.mts";
import { EntryOverviewValidationError, normalizeOverviewTimeZone } from "./entry-overview-model.mts";
import {
  EntryQueryValidationError, isEntryQuerySort, normalizeEntryFilterFactsRequest, normalizeEntryQuery,
  type EntryQuery, type EntryQueryPage, type EntryQuerySort,
} from "./entry-query-model.mts";
import { normalizeFuzzyFields, normalizeSearchFields } from "./entry-search-model.mts";
import { isPlainRecord } from "./plain-record.mts";
import type { SessionQuery } from "./query-session-cache.mts";
import type { TopologyEntry } from "./root-topology-cache.mts";

const ROOT_GROUP_QUERY_LIMIT_DEFAULT = 100;
const ROOT_GROUP_QUERY_LIMIT_MAX = 100;
const SOURCE_CANDIDATE_LIMIT_MAX = 50;

function queryValue<T>(parse: (value: unknown) => T, value: unknown): T {
  try {
    return parse(value);
  } catch (error) {
    if (error instanceof EntryQueryValidationError || error instanceof AnalysisQueryValidationError) {
      throw apiError(error.message, 400, error.code, error.details);
    }
    if (error instanceof EntryOverviewValidationError) throw apiError(error.message, 400, error.code);
    throw error;
  }
}

export function normalizeRepositoryEntryQuery(input: unknown) {
  return queryValue(normalizeEntryQuery, input);
}

export function normalizeRepositoryEntryFilterFactsRequest(input: unknown) {
  return queryValue(normalizeEntryFilterFactsRequest, input);
}

export function normalizeRepositoryAnalysisQuery(input: unknown) {
  return queryValue(normalizeAnalysisQuery, input);
}

export function overviewTimeZone(input: unknown) {
  return queryValue(normalizeOverviewTimeZone, input);
}

type CandidateQuery = Required<ApiRequest<"POST /api/dictionaries/:id/source-candidates/query">["body"]>;
export function normalizeSourceCandidateQuery(body: unknown): CandidateQuery {
  const invalid = (message: string, details?: unknown) => apiError(message, 400, "invalid_source_candidate_query", details);
  if (!isPlainRecord(body)) {
    throw invalid("Source candidate query must be an object");
  }
  const { q, ownerEntryId = "", excludeEntryIds = [], limit = SOURCE_CANDIDATE_LIMIT_MAX } = body;
  if (typeof q !== "string") {
    throw invalid("Source candidate query text must be a string", { field: "q" });
  }
  if (typeof ownerEntryId !== "string") {
    throw invalid("ownerEntryId must be a string", { field: "ownerEntryId" });
  }
  if (!Array.isArray(excludeEntryIds) || !excludeEntryIds.every((entryId: unknown): entryId is string => typeof entryId === "string")) {
    throw invalid("excludeEntryIds must be an array of strings", { field: "excludeEntryIds" });
  }
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > SOURCE_CANDIDATE_LIMIT_MAX) {
    throw invalid(`Source candidate limit must be between 1 and ${SOURCE_CANDIDATE_LIMIT_MAX}`, {
      field: "limit",
      maxLimit: SOURCE_CANDIDATE_LIMIT_MAX,
    });
  }
  return { q: q.trim(), ownerEntryId, excludeEntryIds, limit };
}

function normalizeQueryWindowOffset(value: unknown) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (!/^\d+$/.test(String(value))) {
    throw apiError("Invalid query window offset", 400, "invalid_query_window_offset");
  }
  const offset = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(offset)) {
    throw apiError("Invalid query window offset", 400, "invalid_query_window_offset");
  }
  return offset;
}

export interface RootSearch {
  q: string;
  sort: EntryQuerySort;
  searchFields: Set<string>;
  fuzzyFields: Set<string>;
}
export type RootQuery = RootSearch & EntryQueryPage;

export function normalizeRootGroupEntriesQuery(query: Record<string, unknown> = {}): RootSearch {
  return {
    q: String(query.q || query.query || "").trim(),
    sort: isEntryQuerySort(query.sort) ? query.sort : "lemmaAsc",
    searchFields: normalizeSearchFields(query.fields || query.searchFields),
    fuzzyFields: normalizeFuzzyFields(query.fuzzyFields),
  };
}

export function normalizeRootGroupQuery(query: Record<string, unknown> = {}): RootQuery {
  const rawLimit = query.limit;
  const hasLimit = rawLimit !== undefined && rawLimit !== null && rawLimit !== "";
  const limit = !hasLimit
    ? ROOT_GROUP_QUERY_LIMIT_DEFAULT
    : Number(rawLimit);
  if (
    hasLimit
    && (
      !/^[1-9]\d*$/.test(String(rawLimit))
      || !Number.isSafeInteger(limit)
      || limit > ROOT_GROUP_QUERY_LIMIT_MAX
    )
  ) {
    throw apiError(
      `Root group query limit must be between 1 and ${ROOT_GROUP_QUERY_LIMIT_MAX}`,
      400,
      "invalid_root_group_query_limit",
      { value: rawLimit, maxLimit: ROOT_GROUP_QUERY_LIMIT_MAX },
    );
  }
  return {
    ...normalizeRootGroupEntriesQuery(query),
    limit,
    cursor: String(query.cursor || ""),
    windowOffset: normalizeQueryWindowOffset(query.windowOffset),
    offset: 0,
  };
}

export function canUseSqlEntryQuery(query: EntryQuery) {
  return !query.search.text;
}

export function querySearchText(query: SessionQuery) {
  return query.search?.text ?? query.q ?? "";
}

export function querySearchFields(query: SessionQuery): string[] {
  return [...(query.search?.fields ?? query.searchFields ?? query.fields ?? [])];
}

export function queryFuzzyFields(query: SessionQuery): string[] {
  return [...(query.search?.fuzzyFields ?? query.fuzzyFields ?? [])];
}

// The direction of the primary key and the final tie breakers must match
// the in-memory ordering used by root groups for all six list sorts.
export function sqlOrderClause(sort: EntryQuerySort = "lemmaAsc") {
  const direction = sort.endsWith("Desc") ? "DESC" : "ASC";
  const time = sort.startsWith("updated") ? "updated_at" : sort.startsWith("created") ? "created_at" : "";
  const prefix = time ? `e.${time} ${direction}, ` : "";
  return `${prefix}e.sort_key ${direction}, e.lemma ${direction}, e.position ASC, e.id ASC`;
}

// SQLite compares TEXT byte by byte in UTF-8, which is code point order. UTF-16
// code units put surrogate pairs below U+E000–U+FFFF, so those two ranges swap.
function compareSqlText(left: string | null, right: string | null) {
  const a = String(left ?? "");
  const b = String(right ?? "");
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a.charCodeAt(index);
    const y = b.charCodeAt(index);
    if (x !== y) {
      const rank = (unit: number) => (unit >= 0xe000 ? unit - 0x800 : unit >= 0xd800 ? unit + 0x2000 : unit);
      return rank(x) - rank(y);
    }
  }
  return a.length - b.length;
}

// sqlOrderClause() for records held in memory ({ id, lemma, sortKey, position,
// createdAt, updatedAt }). Root mode sorts its groups with this, so both list
// modes order entries alike and the navigator's segments, cut by the first unit
// of sort_key, are whole in either.
export function compareEntryRecordsInSqlOrder(left: TopologyEntry, right: TopologyEntry, sort: EntryQuerySort = "lemmaAsc") {
  const direction = sort.endsWith("Desc") ? -1 : 1;
  const time = sort.startsWith("updated") ? "updatedAt" : sort.startsWith("created") ? "createdAt" : "";
  return (time ? compareSqlText(left[time], right[time]) * direction : 0)
    || compareSqlText(left.sortKey, right.sortKey) * direction
    || compareSqlText(left.lemma, right.lemma) * direction
    || (left.position - right.position)
    || compareSqlText(left.id, right.id);
}
