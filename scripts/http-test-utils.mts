import http from "node:http";
import { Socket } from "node:net";
import assert from "node:assert/strict";
import { createApiRouter } from "../lib/api-routes.mts";

export function tcpAddress(server: http.Server) {
  const address = server.address();
  assert.ok(address && typeof address !== "string", "Expected a listening TCP socket");
  return address;
}

// Exercise the router directly so a rejected request reaches assert.rejects
// before the HTTP server translates it into an error response.
export function routeIO(method: string, raw?: string) {
  const request = new http.IncomingMessage(new Socket());
  request.method = method;
  if (raw !== undefined) {
    request.headers["content-length"] = String(Buffer.byteLength(raw));
    request.push(Buffer.from(raw));
  }
  request.push(null);
  const response = new http.ServerResponse(request);
  let statusCode = 0;
  let payload = "";
  response.writeHead = function (status: number) {
    statusCode = status;
    return this;
  };
  response.end = function (value?: unknown) {
    if (value !== undefined) {
      assert.ok(typeof value === "string");
      payload = value;
    }
    return this;
  };
  return {
    request, response,
    async run(services: Parameters<typeof createApiRouter>[0], pathname: string) {
      const handled = await createApiRouter(services)(request, response, new URL(pathname, "http://localhost"));
      const body: unknown = payload ? JSON.parse(payload) : null;
      return { handled, statusCode, body, raw: payload };
    },
  };
}
