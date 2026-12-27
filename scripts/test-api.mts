// HTTP setup and read-back for browser tests, comparison runs and demos.
// Use the shared endpoint contracts while keeping fetch independent of the UI.
import type { ApiEndpoint, ApiRequest, ApiResponse, DictionaryExport } from "../lib/api-contract.mts";
import type { TestServer } from "./test-server.mts";

type App = Pick<TestServer, "url" | "dictionaryId">;

// Match each parameter to one path segment, including in raw router tests.
type Segment<S extends string> = S extends `:${string}` ? string : S;
type Segments<S extends string> = S extends `${infer Head}/${infer Tail}`
  ? [Segment<Head>, ...Segments<Tail>] : [Segment<S>];
type Path<P extends string> = P extends `${infer Base}?${string}` ? Base : P;
export type MatchedRoute<Url extends string, K extends ApiEndpoint = ApiEndpoint> =
  K extends ApiEndpoint ? Segments<Path<Url>> extends Segments<K> ? K : never : never;

export async function api<K extends ApiEndpoint>(
  app: App, endpoint: K, options: ApiRequest<NoInfer<K>>,
): Promise<ApiResponse<K>> {
  const [method, pattern] = endpoint.split(" ");
  const params: Record<string, string> = options.params;
  const path = pattern.replace(/:([^/]+)/g, (_, key: string) => encodeURIComponent(params[key]));
  const url = new URL(path, app.url);
  if ("query" in options && options.query) url.search = new URLSearchParams(options.query).toString();
  return fetchJson<K>(method, url, options.body);
}

// Browser fixtures exercise server defaults with short creation forms,
// complete exports and explicit empty objects on bodyless writes.
type BodyArgs<K extends ApiEndpoint> =
  [K] extends [never] ? [unmatchedEndpoint: never] :
  K extends "POST /api/dictionaries" ? [body: Partial<ApiRequest<K>["body"]>] :
  K extends "POST /api/import" ? [body: ApiRequest<K>["body"] | DictionaryExport] :
  K extends `GET ${string}` ? [] :
  undefined extends ApiRequest<K>["body"] ? [body?: Record<string, never>] : [body: ApiRequest<K>["body"]];

// Browser scenarios often reuse a collection URL across several requests.
// Keep the exact URL (including query encoding) used by the scenario.
export function requestPath<M extends string, P extends string>(
  app: App, method: M, pathname: P, ...args: BodyArgs<MatchedRoute<`${M} ${P}`>>
) {
  return fetchJson<MatchedRoute<`${M} ${P}`>>(method, new URL(pathname, app.url), args[0]);
}

async function fetchJson<K extends ApiEndpoint>(method: string, url: URL, body: unknown): Promise<ApiResponse<K>> {
  const response = await fetch(url, {
    method,
    headers: method === "GET" ? {} : { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload: unknown = await response.json();
  if (!response.ok) {
    throw new Error(`${method} ${url.pathname}${url.search} returned ${response.status}: ${JSON.stringify(payload)}`);
  }
  // Response type follows the selected endpoint. Assertions in the calling
  // test verify the actual contents returned by the independent HTTP server.
  return payload as ApiResponse<K>;
}

export function exportDictionary(app: App, dictionaryId = app.dictionaryId) {
  return api(app, "GET /api/export", { params: {}, query: { dictionaryId } });
}

export function getDictionary(app: App, id = app.dictionaryId) {
  return api(app, "GET /api/dictionaries/:id", { params: { id } });
}

export function getEntry(app: App, entryId: string) {
  return api(app, "GET /api/dictionaries/:id/entries/:entryId", { params: { id: app.dictionaryId, entryId } });
}
