// Root mode's requests: windows of root groups, the entries under one root and
// the window that holds an entry.
import { readDeadline, request } from "../core/api.ts";
import type {
  DerivedEntry, RootGroup, RootGroupLocation, RootGroupWindow, RootWindowMetric, SearchSummary,
} from "../../lib/api-contract.mts";
import { entryListParams, type EntryListQuery, type WindowPosition } from "./entry-query-api.ts";

export const ROOT_GROUP_WINDOW_SIZE = 100;

// Root mode takes no filter.
export type RootGroupListQuery = EntryListQuery & { filter: null };
export interface RootGroupResults {
  items: RootGroup[];
  total: number;
  cursor: string;
  // What each window adds up to. Only the first window and a location have it.
  metrics: RootWindowMetric[];
  searchSummary: SearchSummary | null;
}
// Without a root, the group nearest to the group with this index.
export interface RootGroupTarget { entryId: string; rootId: string; near: number }

const limit = String(ROOT_GROUP_WINDOW_SIZE);

function results({ items, pageInfo, searchSummary }: RootGroupWindow): RootGroupResults {
  return { items, total: pageInfo.total, cursor: pageInfo.windowCursor, metrics: pageInfo.windowMetrics, searchSummary };
}

export async function readRootGroupWindow(id: string, query: RootGroupListQuery, { cursor, offset }: WindowPosition, signal?: AbortSignal) {
  return results(await request("GET /api/dictionaries/:id/root-groups", {
    signal: readDeadline(signal), params: { id }, query: { ...entryListParams(query), limit, ...(cursor && { cursor, windowOffset: String(offset) }) },
  }));
}

export async function readRootGroupLocation(
  id: string, query: RootGroupListQuery, { entryId, rootId, near }: RootGroupTarget, signal?: AbortSignal,
): Promise<RootGroupResults & { location: RootGroupLocation }> {
  const result = await request("GET /api/dictionaries/:id/root-groups/location", {
    signal: readDeadline(signal), params: { id },
    query: {
      ...entryListParams(query), entryId, limit,
      ...(rootId ? { preferredRootId: rootId } : { nearGroupIndex: String(near) }),
    },
  });
  return { ...results(result), location: result.location };
}

// All of them at once: a group has no windows of its own.
export async function readRootGroupEntries(id: string, query: RootGroupListQuery, rootId: string, signal?: AbortSignal): Promise<DerivedEntry[]> {
  const { items } = await request("GET /api/dictionaries/:id/root-groups/:rootId/entries", {
    signal: readDeadline(signal), params: { id, rootId }, query: entryListParams(query),
  });
  return items;
}
