import type { MatchedRoute } from "./test-api.mts";
// The repository tests exercise raw URLs (including invalid payloads, query
// aliases and paths). Derive successful reads from the shared route table.
// Split before matching so a single :id cannot consume a path suffix.
import type { ApiEndpoint, ApiEndpoints, ApiRequest, ApiResponse, ReportEndpoint } from "../lib/api-contract.mts";
import type { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import { routeIO } from "./http-test-utils.mts";

// Repository tests also check the extra diagnostics returned by the repository.
type Success<K extends ApiEndpoint, B> =
  [K] extends [never] ? unknown :
  K extends ReportEndpoint ? B extends ApiRequest<K>["body"] ? ApiResponse<K, B> : unknown :
  K extends "GET /api/dictionaries/:id/root-groups/location"
    ? Awaited<ReturnType<SqliteDictionaryRepository["locateRootGroupQueryWindow"]>> :
  K extends "GET /api/dictionaries/:id/entries/:entryId/location"
    ? Awaited<ReturnType<SqliteDictionaryRepository["locateEntryQueryWindow"]>> :
  K extends "POST /api/dictionaries/:id/entries/filter-facts"
    ? Awaited<ReturnType<SqliteDictionaryRepository["getEntryFilterFacts"]>> :
  ApiEndpoints[K]["response"];

export async function callApi<M extends string, P extends string, const B = undefined>(
  repository: SqliteDictionaryRepository, method: M, urlPath: P, body?: B,
) {
  const result = await routeIO(method, JSON.stringify(body)).run({ repository }, urlPath);
  // Errors are thrown by the router. An unmatched route has no typed body.
  return { ...result, body: result.body as Success<MatchedRoute<`${M} ${P}`>, B> };
}
