import { request } from "../../../app/core/api.ts";
import type { EntryConditions } from "../../../app/workspace/entry-conditions.ts";
import type { EntryFilters, ResultVariant } from "../../../app/workspace/entry-filters.ts";
import type { EntryQuery } from "../../../app/workspace/entry-query.ts";
import { entryListParams, readEntryLocation } from "../../../app/workspace/entry-query-api.ts";

export async function checkEntryQuery(
  query: EntryQuery, filters: EntryFilters, conditions: EntryConditions, variant: ResultVariant,
) {
  const params = { id: "d" };
  const results = query.current();
  if (results) entryListParams(results);
  filters.open([variant]);
  query.show(new Set([0]), { load: true });
  const located = await readEntryLocation("d", { filter: variant, search: conditions.search(), sort: conditions.sort() }, "e");
  if (located.location.found) located.location.windowIndex.toFixed();
  const overview = await request("GET /api/dictionaries/:id/entry-overview", { params, query: { tz: "UTC", sort: "lemmaAsc" } });
  const roots = await request("GET /api/dictionaries/:id/root-group-overview", { params, query: { tz: "UTC" } });
  roots.buckets[0].matchedGroupDerivedCount.toFixed();
  overview.buckets[0].count.toFixed();
  // @ts-expect-error Root overview metrics are not available in the ordinary list.
  overview.buckets[0].derivedCount;
  // @ts-expect-error The root overview takes search fields and order but no entry filter.
  await request("GET /api/dictionaries/:id/root-group-overview", { params, query: { filter: "n" } });
  // @ts-expect-error An overview covers the full result set, not just a window.
  await request("GET /api/dictionaries/:id/entry-overview", { params, query: { limit: "50" } });
  // @ts-expect-error Conditions that were not asked for yet have no results.
  query.current().windows;
  // @ts-expect-error Only the query changes its state.
  if (results) results.status = "success";
  // @ts-expect-error An entry that is not in the results has no window.
  located.location.windowIndex;
  // @ts-expect-error A filter by result names what it counted.
  filters.open([{ titleDescriptor: { key: "missingCategory" }, resultSource: variant.resultSource }]);
  // @ts-expect-error The active variant changes by opening or cycling a filter.
  filters.current().resultCount = 1;
  // @ts-expect-error An unknown order would fall back to the default on the server.
  conditions.setSort("lemma");
  // @ts-expect-error Every field keeps its own switches.
  conditions.setFields({ lemma: { enabled: true, fuzzy: true } });
  // @ts-expect-error The filter goes to the list as serialized text.
  await request("GET /api/dictionaries/:id/entries", { params, query: { filter: { part: "n" } } });
  // @ts-expect-error The list endpoint cannot say where an entry is.
  (await request("GET /api/dictionaries/:id/entries", { params, query: {} })).location;
}
