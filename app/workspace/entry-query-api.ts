// The plain list's requests. A structure filter goes to the entries endpoint,
// a filter by analysis or quality result to the endpoint of that result.
import { readDeadline, request } from "../core/api.ts";
import type {
  EntryListParams, EntryLocation, FeatureSummary, ListedEntry, QualityIssue, QualitySummary, ResultSource,
  SearchSummary, WindowResponse,
} from "../../lib/api-contract.mts";
import {
  serializeEntryFilter, type EntryFilter, type EntryQuerySort, type EntrySearchQuery,
} from "../../lib/entry-query-model.mts";

export const ENTRY_WINDOW_SIZE = 200;
export const QUALITY_SOURCE: Readonly<ResultSource> = Object.freeze({ type: "dictionaryQuality", version: 1, options: {} });

export interface StructureFilter { filter: EntryFilter }
export interface ResultFilter { resultSource: ResultSource; category: string; value: string; scope: string }

// Everything a request needs, fixed when the query starts. The controls can
// change while a window is still waiting to be read.
export interface EntryListQuery {
  filter: Readonly<StructureFilter> | Readonly<ResultFilter> | null;
  search: EntrySearchQuery;
  sort: EntryQuerySort;
}
export interface WindowPosition { cursor: string; offset: number }
export interface ListEntry extends ListedEntry { qualityIssues?: QualityIssue[] }
export interface EntryWindow {
  items: ListEntry[];
  total: number;
  cursor: string;
  searchSummary: SearchSummary | null;
  // How many entries each value of the filtered result has.
  resultSummary: FeatureSummary | QualitySummary | null;
}

// Root mode and the list overview take the same parameters.
export function entryListParams({ filter, search, sort }: EntryListQuery): EntryListParams {
  return {
    ...(search.text && { q: search.text }),
    ...(filter && "filter" in filter && { filter: serializeEntryFilter(filter.filter) }),
    sort,
    fields: search.fields.join(","),
    ...(search.fuzzyFields.length && { fuzzyFields: search.fuzzyFields.join(",") }),
  };
}

function entryWindow(
  { pageInfo, searchSummary }: WindowResponse<unknown>, items: ListEntry[],
  resultSummary: EntryWindow["resultSummary"] = null,
): EntryWindow {
  return { items, total: pageInfo.total, cursor: pageInfo.windowCursor, searchSummary, resultSummary };
}

function featureQuery({ resultSource, category, value, scope }: ResultFilter, { search, sort }: EntryListQuery, position?: WindowPosition) {
  return {
    source: resultSource,
    view: { category, ...(value && { value }), ...(scope && { scope }), search, sort },
    page: resultPage(position),
  };
}

function qualityQuery({ resultSource, category, value }: ResultFilter, { search, sort }: EntryListQuery, position?: WindowPosition) {
  return {
    source: resultSource,
    view: { itemKind: "entry" as const, selector: { group: category, ...(value && { value }) }, search, sort },
    page: resultPage(position),
  };
}

// A cursor comes with the first answer and opens every other window.
function resultPage(position?: WindowPosition) {
  return { limit: ENTRY_WINDOW_SIZE, ...(position?.cursor && { cursor: position.cursor, windowOffset: position.offset }) };
}

export async function readEntryWindow(id: string, query: EntryListQuery, position: WindowPosition, signal?: AbortSignal): Promise<EntryWindow> {
  const params = { id };
  const { filter } = query;
  if (!filter || "filter" in filter) {
    const result = await request("GET /api/dictionaries/:id/entries", {
      signal: readDeadline(signal), params, query: {
        ...entryListParams(query), limit: String(ENTRY_WINDOW_SIZE),
        ...(position.cursor && { cursor: position.cursor, windowOffset: String(position.offset) }),
      },
    });
    return entryWindow(result, result.items);
  }
  if (filter.resultSource.type === QUALITY_SOURCE.type) {
    const result = await request("POST /api/dictionaries/:id/quality/query", { signal: readDeadline(signal), params, body: qualityQuery(filter, query, position) });
    return qualityWindow(result);
  }
  const result = await request("POST /api/dictionaries/:id/analysis/features/query", { signal: readDeadline(signal), params, body: featureQuery(filter, query, position) });
  return entryWindow(result, result.items.map(({ entry }) => entry), result.summary);
}

function qualityWindow(result: WindowResponse<{ entry: ListedEntry; issues: QualityIssue[] }> & { summary: QualitySummary }) {
  return entryWindow(result, result.items.map(({ entry, issues }) => ({ ...entry, qualityIssues: issues })), result.summary);
}

export async function readEntryLocation(
  id: string, query: EntryListQuery, entryId: string, signal?: AbortSignal,
): Promise<EntryWindow & { location: EntryLocation }> {
  const { filter } = query;
  if (!filter || "filter" in filter) {
    const result = await request("GET /api/dictionaries/:id/entries/:entryId/location", {
      signal: readDeadline(signal), params: { id, entryId }, query: { ...entryListParams(query), limit: String(ENTRY_WINDOW_SIZE) },
    });
    return { ...entryWindow(result, result.items), location: result.location };
  }
  if (filter.resultSource.type === QUALITY_SOURCE.type) {
    const result = await request("POST /api/dictionaries/:id/quality/location", {
      signal: readDeadline(signal), params: { id }, body: { ...qualityQuery(filter, query), entryId },
    });
    return { ...qualityWindow(result), location: result.location };
  }
  const result = await request("POST /api/dictionaries/:id/analysis/features/location", {
    signal: readDeadline(signal), params: { id }, body: { ...featureQuery(filter, query), entryId },
  });
  return { ...entryWindow(result, result.items.map(({ entry }) => entry), result.summary), location: result.location };
}

// Whether any entry matches each filter, without a search. At most
// ENTRY_FILTER_FACTS_MAX filters.
export async function readFilterFacts(id: string, filters: EntryFilter[], signal?: AbortSignal): Promise<boolean[]> {
  const { facts } = await request("POST /api/dictionaries/:id/entries/filter-facts", {
    signal: readDeadline(signal), params: { id }, body: { filters: filters.map((filter, index) => ({ id: `filter-${index}`, filter })) },
  });
  return filters.map((_, index) => facts[`filter-${index}`].available);
}
