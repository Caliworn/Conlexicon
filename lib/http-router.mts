import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import type { ApiEndpoint, ApiEndpoints, ApiParams } from "./api-contract.mts";
import { readRequestBody, sendJson } from "./http-utils.mts";

interface Reply {
  status: 200 | 201;
  headers: OutgoingHttpHeaders;
}

interface RouteInput<K extends ApiEndpoint> {
  params: ApiParams<K>;
  query: URLSearchParams;
  read: (maxBytes?: number) => Promise<unknown>;
  reply: Reply;
}

type Handler<K extends ApiEndpoint> = (input: Pick<RouteInput<K>,
  "params" | "reply"
  | ("query" extends keyof ApiEndpoints[K] ? "query" : never)
  | ("body" extends keyof ApiEndpoints[K] ? "read" : never)
>) => Promise<ApiEndpoints[K]["response"]>;

export type ApiHandlers = { [K in ApiEndpoint]: Handler<K> };

// The literal path and each parameter occupy exactly one segment. Split
// before decoding: an imported entry ID may itself contain a slash or %.
function bind<K extends ApiEndpoint>(endpoint: K, handlers: ApiHandlers) {
  const handler = handlers[endpoint];
  const [method, pattern] = endpoint.split(" ");
  const parts = pattern.split("/");
  return {
    matches(verb: string | undefined, segments: string[]) {
      return method === verb && parts.length === segments.length
        && parts.every((part, i) => part.startsWith(":") ? segments[i] !== "" : part === segments[i]);
    },
    async run(segments: string[], query: URLSearchParams, request: IncomingMessage, response: ServerResponse) {
      const params: Record<string, string> = {};
      parts.forEach((part, i) => {
        if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(segments[i]);
      });
      const reply: Reply = { status: 200, headers: {} };
      const input: RouteInput<K> = {
        // Each parameter in this handler's own pattern was decoded above.
        params: params as ApiParams<K>, query, reply,
        read: maxBytes => readRequestBody(request, { maxBytes }),
      };
      const body = await handler(input);
      sendJson(response, reply.status, body, reply.headers);
    },
  };
}

export function routeRequests(handlers: ApiHandlers) {
  // The call site supplies the complete, closed table of endpoints.
  const routes = (Object.keys(handlers) as ApiEndpoint[]).map(key => bind(key, handlers));
  return async function routeApi(request: IncomingMessage, response: ServerResponse, url: URL) {
    const segments = url.pathname.split("/");
    const route = routes.find(candidate => candidate.matches(request.method, segments));
    if (!route) return false;
    await route.run(segments, url.searchParams, request, response);
    return true;
  };
}
