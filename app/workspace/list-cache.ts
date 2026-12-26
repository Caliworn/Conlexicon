// The root-group query and tag usage share one LRU and one dictionary
// invalidation boundary. Do not allocate fresh budgets for each consumer.
import type { DerivedEntry, TagUsageRow } from "../../lib/api-contract.mts";
import { QueryPageCache } from "../../lib/query-page-cache.mts";
import type { RootGroupResults } from "./root-group-query-api.ts";

export type ListCache = QueryPageCache<RootGroupResults | DerivedEntry[] | { rows: TagUsageRow[] }>;

export function createListCache(): ListCache {
  return new QueryPageCache({ maxEntries: 4, maxBytes: 16 * 1024 * 1024 });
}
