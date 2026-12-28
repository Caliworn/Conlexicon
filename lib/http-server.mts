import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import { createApiRouter } from "./api-routes.mts";
import { apiErrorResponse } from "./api-error.mts";
import { assertHttpAccess } from "./http-access.mts";
import { sendJson, sendText } from "./http-utils.mts";
import { createStaticFileServer } from "./static-server.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.mts";

interface ServerOptions {
  repository: SqliteDictionaryRepository;
  rootDir: string;
  serverVersion: string;
  lanDebug?: string;
  reportError?: (error: unknown) => void;
}

// Both callers run while the server is listening on a TCP port.
export function listeningPort(server: http.Server) {
  return (server.address() as AddressInfo).port;
}

export function createHttpServer({ repository, rootDir, serverVersion, lanDebug = "", reportError = console.error }: ServerOptions) {
  const lanEnabled = lanDebug === "1";
  const listenHost = lanEnabled ? "0.0.0.0" : "127.0.0.1";
  const lanAddresses = lanEnabled ? [...new Set(Object.values(os.networkInterfaces())
    .flatMap(addresses => addresses ?? [])
    .filter((address) => address.family === "IPv4" && !address.internal)
    .map((address) => address.address))] : [];
  const routeApi = createApiRouter({ repository });
  const serveStatic = createStaticFileServer(rootDir, serverVersion);
  // Missing Host is rejected by our boundary with the specified 403 response.
  const server = http.createServer({ requireHostHeader: false }, async (request, response) => {
    let url: URL | undefined;
    try {
      // Server-side IncomingMessage always has a request URL. Never take its base from Host.
      url = new URL(request.url!, "http://localhost");
      assertHttpAccess(request, url, { port: listeningPort(server), lanAddresses });
      if (url.pathname.startsWith("/api/") && (await routeApi(request, response, url))) {
        return;
      }
      await serveStatic(request, response, url);
    } catch (error) {
      reportError(error);
      if (!url) {
        sendText(response, 400, "Invalid request URL");
        return;
      }
      const { status, body } = apiErrorResponse(error);
      if (url.pathname.startsWith("/api/")) {
        sendJson(response, status, body);
      } else {
        sendText(response, status, body.error.message);
      }
    }
  });
  return { server, listenHost, lanAddresses };
}
