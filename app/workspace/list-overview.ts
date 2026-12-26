// Hover is the only trigger. Redrawing a window must not retry a failed
// overview. A rebuilt query has a different identity even at the same
// dictionary version, with the same search terms and sort order.
import type { EntryOverview, RootGroupOverview } from "../../lib/api-contract.mts";
import { request } from "../core/api.ts";
import { entryListParams, type EntryListQuery } from "./entry-query-api.ts";

type Query = Readonly<EntryListQuery & { dictionaryId: string }>;
export type ListOverview =
  | { root: true; data: RootGroupOverview }
  | { root: false; data: EntryOverview };

function checkSegments(result: EntryOverview, query: Query) {
  if (result?.sort !== query.sort || !Array.isArray(result.buckets)
    || !["", "day", "month", "year"].includes(result.grain)) throw new Error("Invalid overview");
  let end = 0;
  for (const segment of result.buckets) {
    if (typeof segment?.key !== "string" || segment.start !== end
      || !Number.isSafeInteger(segment.count) || segment.count <= 0) throw new Error("Invalid overview segment");
    end += segment.count;
  }
  if (result.total !== end) throw new Error("Incomplete overview");
}
async function readOverview(query: Query, root: boolean, signal: AbortSignal): Promise<ListOverview> {
  const params = { id: query.dictionaryId };
  const search = { ...entryListParams(query), tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  if (root) {
    const data = await request("GET /api/dictionaries/:id/root-group-overview", { params, query: search, signal });
    checkSegments(data, query);
    for (const { derivedGroupCount, derivedCount, matchedGroupCount, matchedGroupDerivedCount } of data.buckets) {
      if (![derivedGroupCount, derivedCount, matchedGroupCount, matchedGroupDerivedCount]
        .every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error("Invalid root overview metrics");
    }
    return { root, data };
  }
  const data = await request("GET /api/dictionaries/:id/entry-overview", { params, query: search, signal });
  checkSegments(data, query);
  return { root, data };
}

export function createListOverview(changed: () => void, read = readOverview) {
  let current: { query: Query; root: boolean; controller: AbortController; result: ListOverview | null } | null = null;
  function reset() {
    current?.controller.abort();
    current = null;
  }
  function retain(query: Query, root: boolean) {
    if (current && (current.query !== query || current.root !== root)) reset();
  }
  function hover(query: Query, root: boolean) {
    if (current?.query === query && current.root === root) return;
    if (query.filter && ("resultSource" in query.filter || root)) return;
    reset();
    const controller = new AbortController();
    const pending = { query, root, controller, result: null };
    current = pending;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
    void read(query, root, signal).then(result => {
      if (current !== pending) return;
      current = { ...pending, result };
      changed();
    }, error => {
      if (current !== pending) return;
      current = null;
      console.error("Entry list overview request failed", error);
    });
  }
  function get(query: Query | null, root: boolean) {
    return current && current.query === query && current.root === root ? current.result : null;
  }
  return { hover, get, reset, retain };
}
