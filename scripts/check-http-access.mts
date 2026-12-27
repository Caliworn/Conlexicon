import type { SqliteDictionaryRepository } from "../lib/sqlite-dictionary-repository.mts";
import { routeIO, tcpAddress } from "./http-test-utils.mts";
import { record, required } from "./test-assertions.mts";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import { stripTypeScriptTypes } from "node:module";
import os from "node:os";
import path from "node:path";
import { createHttpServer } from "../lib/http-server.mts";
import {
  createStaticFileServer, PUBLIC_STATIC_FILES, CLIENT_DIR, clientScripts, FIRST_PAINT_CACHE, prepareFirstPaintScript,
} from "../lib/static-server.mts";
import { createTempSqliteRepository, requireSqliteRuntime } from "./sqlite-check-utils.mts";
import { checkEntryApi } from "./entry-api-contract.mts";
import { checkAutosaveApi } from "./autosave-api-contract.mts";
import { checkConfigApi } from "./config-api-contract.mts";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const isTypeScript = (file: string) => /\.m?ts$/.test(file);
// What the static server sends for a TypeScript file: its source with the types stripped.
const strip = (source: string) => Buffer.from(stripTypeScriptTypes(source, { mode: "strip" }));

interface RequestOptions {
  method?: string;
  host?: string | null;
  origin?: string;
  contentType?: string;
  body?: unknown;
}

interface Reply {
  status?: number;
  headers: http.IncomingHttpHeaders;
  buffer: Buffer;
  text: string;
  json: unknown;
}

function request(port: number, pathname: string, {
  method = "GET", host = `localhost:${port}`, origin, contentType, body,
}: RequestOptions = {}) {
  return new Promise<Reply>((resolve, reject) => {
    const payload = body === undefined ? undefined : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const req = http.request({
      hostname: "127.0.0.1", port, path: pathname, method, setHost: false,
      headers: {
        Connection: "close",
        ...(host === null ? {} : { Host: host }),
        ...(origin === undefined ? {} : { Origin: origin }),
        ...(contentType === undefined ? {} : { "Content-Type": contentType }),
        ...(payload === undefined ? {} : { "Content-Length": payload.length }),
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString("utf8");
        try {
          resolve({
            status: response.statusCode, headers: response.headers, buffer, text,
            json: text && response.headers["content-type"]?.startsWith("application/json") ? JSON.parse(text) : null,
          });
        } catch (error) {
          reject(new Error(`Invalid JSON from ${method} ${pathname}`, { cause: error }));
        }
      });
    });
    req.on("error", reject);
    req.setTimeout(3000, () => req.destroy(new Error(`Request timed out: ${method} ${pathname}`)));
    req.end(payload);
  });
}

function assertError(response: Reply, status: number, code: string) {
  assert.equal(response.status, status);
  assert.equal(record(record(response.json).error).code, code);
}

type TestContext = ReturnType<typeof createHttpServer> & {
  port: number;
  repository: SqliteDictionaryRepository;
  expectedErrors: unknown[];
};

async function withServer(lanDebug: string | undefined, fn: (context: TestContext) => Promise<void>, rootDir = ROOT_DIR) {
  const context = await createTempSqliteRepository("conlexicon-http-access-");
  // Scope failures to this server. SQLite and the TypeScript stripper can
  // report runtime warnings to the process console on supported Node versions.
  const expectedErrors: unknown[] = [];
  const { server, listenHost, lanAddresses } = createHttpServer({
    repository: context.repository, rootDir, lanDebug, reportError: error => expectedErrors.push(error),
  });
  let port: number | undefined;
  try {
    await context.repository.ensureDataStore();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      // Exercise even the LAN Host/Origin rules over loopback. Check the
      // requested bind separately; never expose a writable fixture.
      assert.equal(listenHost, lanDebug === "1" ? "0.0.0.0" : "127.0.0.1");
      server.listen(0, "127.0.0.1", resolve);
    });
    port = tcpAddress(server).port;
    await fn({ port, server, repository: context.repository, lanAddresses, listenHost, expectedErrors });
    for (const reason of expectedErrors) {
      const error = record(reason);
      assert.ok(error.status === 403 || error.status === 415
        || error.code === "ERR_INVALID_URL" || error.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX", String(error.stack || reason));
    }
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await assert.rejects(request(required(port), "/"), { code: "ECONNREFUSED" });
    }
    await context.cleanup();
  }
}

async function checkHosts(port: number) {
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, `LOCALHOST:${port}`]) {
    assert.equal((await request(port, "/api/state", { host })).status, 200);
    assert.equal((await request(port, "/", { host })).status, 200);
  }
  for (const host of [`evil.example:${port}`, `localhost:${port + 1}`, null, "[invalid"]) {
    assertError(await request(port, "/api/state", { host }), 403, "forbidden_host");
    const staticResponse = await request(port, "/", { host });
    assert.equal(staticResponse.status, 403);
    assert.match(required(staticResponse.headers["content-type"]), /^text\/plain/);
  }
  assertError(await request(port, "/api/dictionaries", {
    method: "POST", host: `evil.example:${port}`, origin: "http://evil.example", contentType: "text/plain", body: "not JSON",
  }), 403, "forbidden_host");
  const malformedUrl = await request(port, "http://[");
  assert.equal(malformedUrl.status, 400);
  assert.equal(malformedUrl.text, "Invalid request URL");
  assert.equal((await request(port, "/api/state")).status, 200, "Malformed input must not stop the server");
}

async function checkWrites(port: number) {
  const origin = `http://localhost:${port}`;
  const create = (options: RequestOptions = {}) => request(port, "/api/dictionaries", {
    method: "POST", origin, contentType: "application/json", body: { name: "HTTP boundary check" }, ...options,
  });
  const first = await create();
  assert.equal(first.status, 201);
  assert.equal((await create({ origin: undefined })).status, 201);
  const count = async () => {
    const { dictionaries } = record((await request(port, "/api/state")).json);
    assert.ok(Array.isArray(dictionaries));
    return dictionaries.length;
  };
  const id = record(first.json).id;
  assert.ok(typeof id === "string");
  const before = await count();
  for (const rejectedOrigin of ["http://evil.example", "null", `http://127.0.0.1:${port}`]) {
    assertError(await create({ origin: rejectedOrigin, contentType: "text/plain", body: "not JSON" }), 403, "forbidden_origin");
  }
  assert.equal(await count(), before);
  for (const contentType of ["text/plain", undefined, "application/x-www-form-urlencoded"]) {
    assertError(await create({ contentType, body: "not JSON" }), 415, "unsupported_media_type");
  }
  assertError(await request(port, `/api/dictionaries/${id}`, {
    method: "DELETE", origin,
  }), 415, "unsupported_media_type");
  assert.equal(await count(), before);
  for (const contentType of ["application/json; charset=utf-8", "Application/JSON"]) {
    assert.equal((await create({ contentType })).status, 201);
  }
  const autosave = await request(port, `/api/dictionaries/${id}/autosave`, {
    method: "POST", origin, contentType: "application/json", body: { docs: { markdown: "beacon-compatible save" } },
  });
  assert.equal(autosave.status, 200);
  assert.equal(record(record(autosave.json).docs).markdown, "beacon-compatible save");
  assert.equal(record(record((await request(port, `/api/dictionaries/${id}`)).json).docs).markdown, "beacon-compatible save");
  assert.equal((await request(port, `/api/dictionaries/${id}`, {
    method: "DELETE", origin, contentType: "application/json",
  })).status, 200);
  assert.equal(await count(), before + 1);
  // Read requests do not acquire write-origin or media-type requirements.
  assert.equal((await request(port, "/api/state", { origin: "http://evil.example", contentType: "text/plain" })).status, 200);
}

// Method and literal segments must agree before accepting a match. Imported
// entry IDs can also be the literal name of a collection operation.
async function checkEntryPaths(port: number, repository: SqliteDictionaryRepository) {
  const id = "dict-paths";
  const names = ["batch", "create-source", "filter-facts", "路径/%2F?#"];
  await repository.importDictionary({ id, entries: names.map(name => ({ id: name, lemma: name })) });
  const base = `/api/dictionaries/${id}/entries`;
  for (const name of names) {
    const found = await request(port, `${base}/${encodeURIComponent(name)}`);
    assert.equal(found.status, 200);
    assert.equal(record(found.json).id, name);
  }
  const preview = await request(port, base + "/batch", {
    method: "POST", contentType: "application/json", body: { operation: "generateIpa", mode: "all", dryRun: true },
  });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.json, { operation: "generateIpa", targetCount: names.length, dryRun: true });
  for (const suffix of ["/", "//batch", "/batch/", "/batch/unused"]) {
    assert.equal((await request(port, base + suffix)).status, 404, suffix);
  }
}

async function checkRequestBodies(port: number, repository: SqliteDictionaryRepository) {
  const send = (method: string, path: string, body?: unknown) => request(port, path, { method, contentType: "application/json", body });
  // An absent body still behaves like {}. JSON null is a different input.
  const empty = await send("POST", "/api/dictionaries");
  assert.equal(empty.status, 201);
  const { id } = record(empty.json);
  assert.ok(typeof id === "string");
  const base = `/api/dictionaries/${id}`;
  assert.equal((await send("PUT", base + "/meta", {
    name: "Keep title", language: "Keep language", description: "Keep description",
  })).status, 200);
  assert.equal((await send("PUT", base + "/docs", { markdown: "Keep document" })).status, 200);

  const snapshot = async () => [await repository.readState(), await repository.exportDictionary(id)];
  const before = await snapshot();
  assertError(await send("POST", "/api/dictionaries", "{"), 400, "invalid_json_body");
  for (const [method, path, code] of [
    ["PUT", "/api/preferences", "invalid_request_body"],
    ["POST", "/api/dictionaries", "invalid_request_body"],
    ["POST", "/api/import", "invalid_import_payload"],
    ["PUT", base + "/meta", "invalid_request_body"],
    ["POST", base + "/autosave", "invalid_autosave_payload"],
    ["PUT", base + "/settings", "invalid_settings_payload"],
    ["PUT", base + "/docs", "invalid_docs_payload"],
    ["PUT", base + "/morphology", "invalid_morphology_payload"],
    ["PUT", base + "/settings/ipa", "invalid_ipa_settings_payload"],
    ["POST", base + "/morphology/assignment-preview", "invalid_morphology_payload"],
    ["POST", base + "/entries/batch", "invalid_entry_batch_payload"],
    ["POST", base + "/entries/create-source", "invalid_entry_payload"],
    ["POST", base + "/entries", "invalid_entry_payload"],
    ["PATCH", base + "/entries", "invalid_entry_updates_payload"],
    ["PUT", base + "/entries/entry1", "invalid_entry_payload"],
    ["POST", base + "/entries/filter-facts", "invalid_entry_filter_facts_payload"],
    ["POST", base + "/source-candidates/query", "invalid_source_candidate_query"],
    ["POST", base + "/tag-registry/changes", "invalid_tag_registry_change"],
    ["POST", base + "/analysis/query", "invalid_analysis_query_payload"],
    ["POST", base + "/analysis/features/query", "invalid_feature_result_query_payload"],
    ["POST", base + "/analysis/features/location", "invalid_feature_result_location_payload"],
    ["POST", base + "/corpus/items", "invalid_corpus_payload"],
    ["PUT", base + "/corpus/items/item1", "invalid_corpus_payload"],
    ["POST", base + "/corpus/groups/rename", "invalid_corpus_group_rename"],
    ["POST", base + "/corpus/items/item1/move", "invalid_corpus_move"],
    ["POST", base + "/quality/query", "invalid_quality_query_payload"],
    ["POST", base + "/quality/location", "invalid_quality_location_payload"],
  ]) {
    for (const value of [null, [], true, 42, "text"]) {
      const body = JSON.stringify(value);
      const response = await send(method, path, body);
      assert.deepEqual([response.status, record(record(response.json).error).code], [400, code], `${method} ${path} with ${body}`);
    }
  }
  // A malformed wrapper must not become an empty replacement.
  for (const [method, path, body, code] of [
    ["PUT", "/meta", { name: null }, "invalid_request_body"],
    ["PUT", "/meta", { description: {} }, "invalid_request_body"],
    ["PUT", "/settings", { settings: [] }, "invalid_settings_payload"],
    ["PUT", "/morphology", { morphology: null }, "invalid_morphology_payload"],
    ["PUT", "/docs", { docs: null }, "invalid_docs_payload"],
    ["PUT", "/docs", { docs: { markdown: false } }, "invalid_docs_payload"],
    ["PUT", "/docs", { markdown: [] }, "invalid_docs_payload"],
    ["POST", "/autosave", { docs: { markdown: {} } }, "invalid_docs_payload"],
  ] as const) {
    assertError(await send(method, base + path, body), 400, code);
  }
  assertError(await send("POST", "/api/dictionaries", { language: [] }), 400, "invalid_request_body");
  assert.deepEqual(await snapshot(), before);
}

const resource = (file: string) => path.join(ROOT_DIR, file === "index.html" || file.startsWith("client/") ? CLIENT_DIR : "", file);

async function checkStaticResources(port: number) {
  const chunks = await clientScripts(ROOT_DIR);
  const expectedTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png", ".ttf": "font/ttf",
    ".ts": "text/javascript; charset=utf-8", ".mts": "text/javascript; charset=utf-8",
  };
  for (const file of [...PUBLIC_STATIC_FILES, ...chunks]) {
    const source = await fs.readFile(resource(file));
    const content = isTypeScript(file) ? strip(source.toString("utf8")) : source;
    if (isTypeScript(file)) {
      assert.equal(content.toString("utf8").split("\n").length, source.toString("utf8").split("\n").length, `${file}: stripping keeps the lines`);
    }
    const response = await request(port, `/${file}`);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers["content-type"], expectedTypes[path.extname(file)], file);
    assert.deepEqual(response.buffer, content, file);
    const head = await request(port, `/${file}`, { method: "HEAD" });
    assert.equal(head.status, 200, file);
    assert.equal(head.headers["content-type"], response.headers["content-type"], file);
    assert.equal(Number(head.headers["content-length"]), content.length, file);
    assert.equal(head.buffer.length, 0, "HEAD must not include a response body");
  }
  assert.equal((await request(port, "/")).text, await fs.readFile(resource("index.html"), "utf8"));
  for (const pathname of [
    "/.git/config", "/data/index.json", "/DATA/index.json", "/server.js",
    "/lib/server.mts", "/lib/http-server.mts", "/lib/http-router.mts", "/lib/api-routes.mts", "/lib/static-server.mts",
    "/lib/sqlite-dictionary-repository.mts", "/APP.JS", "/%2e%2e/package.json", "/lib/../server.js",
    "/app.js", "/workbench.ts", "/ui/App.vue", "/ui/application.ts", "/ui/main.ts", "/client/not-built-12345678.js", "/client.json", "/dist/conlexicon/index.html",
    "/" + FIRST_PAINT_CACHE, "/" + CLIENT_DIR + "/" + FIRST_PAINT_CACHE,
    "/app/core/page-registry.ts", "/node_modules/vue/package.json", "/.env", "/%61pp.js", "/lib%2ftag-model.js", "/%", "/assets/liquid-glass-lab/not-public.jpg",
  ]) {
    assert.equal((await request(port, pathname)).status, 404, `${pathname} is outside the public resource boundary`);
  }
  assert.equal((await request(port, "/index.html", { method: "POST" })).status, 405);
  assert.equal((await request(port, `/${chunks[0]}?version=test`)).status, 200);
}

// A TypeScript file is stripped again when it changes, and one that does not strip is a 500 that
// the next request after the fix recovers from, with the same server.
async function checkTypeScriptStripping() {
  const file = "boot.ts";
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-strip-"));
  try {
    const target = path.join(rootDir, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const cache = path.join(rootDir, CLIENT_DIR, FIRST_PAINT_CACHE);
    await fs.mkdir(path.dirname(cache), { recursive: true });
    const original = await fs.readFile(resource(file), "utf8");
    await fs.writeFile(target, original);
    await withServer(undefined, async ({ port }) => {
      const get = () => request(port, `/${file}`);
      assert.equal((await request(port, "/")).status, 503);
      assert.deepEqual((await get()).buffer, strip(original));
      const changed = `${original}export const added: number = 1;\n`;
      const prepared = prepareFirstPaintScript(original);
      await fs.writeFile(cache, JSON.stringify({ [file]: prepared }));
      await fs.writeFile(target, changed);
      assert.deepEqual((await get()).buffer, strip(changed), "a changed file is stripped again");
      await fs.writeFile(target, `${original}export enum Unsupported { A }\n`);
      const failed = await get();
      assert.equal(failed.status, 500, "syntax that strip mode does not support is a 500");
      assert.match(failed.text, /enum/);
      await fs.writeFile(cache, JSON.stringify({ [file]: { ...prepared, script: "throw new Error()" } }));
      await fs.writeFile(target, original);
      const recovered = await get();
      assert.equal(recovered.status, 200, "the fixed file is served without a restart");
      assert.deepEqual(recovered.buffer, strip(original), "damaged prepared code must never replace a source script");
      await fs.writeFile(cache, "{");
      await fs.writeFile(target, changed);
      assert.deepEqual((await get()).buffer, strip(changed), "an interrupted watch build still serves the current script");
    }, rootDir);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
}


// Replace only a disposable build, while the same HTTP server keeps serving
// its real temporary database. An interrupted or mixed build must be explicit.
async function checkClientRefresh() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-client-"));
  const target = path.join(root, CLIENT_DIR);
  const old = "client/main-12345678.js";
  const main = "client/main-87654321.js";
  const dependency = "client/models-Q_2-5p8b.js";
  const page = (name: string) => '<script type="module" src="' + name + '"></script>';
  const write = (name: string, body: string) => fs.writeFile(path.join(target, name), body);
  const manifest = (...files: unknown[]) => write("client.json", JSON.stringify(files));
  try {
    await fs.mkdir(path.join(target, "client"), { recursive: true });
    await withServer(undefined, async ({ port }) => {
      async function broken(file = "/") {
        const response = await request(port, file);
        assert.equal(response.status, 503, "an incomplete release is unavailable");
        assert.match(response.text, /npm run build/);
        assert.ok(!response.text.includes(root));
      }
      await broken();
      await manifest(old);
      await broken();
      await write("index.html", page(old));
      await broken();
      await write(old, "export const version = 1;");
      assert.equal((await request(port, "/")).text, page(old));
      await write("index.html", page(main));
      await broken("/index.html");
      await manifest(main, dependency);
      await write(main, 'import "./models-Q_2-5p8b.js";');
      await broken();
      await broken("/" + dependency);
      // Watch mode can expose an empty output or a manifest that omitted
      // an eagerly preloaded chunk before the new files are all in place.
      await write(dependency, "");
      await broken();
      await broken("/" + dependency);
      await write(dependency, "export {};");
      const preload = '<link rel="modulepreload" href="' + dependency + '">';
      await write("index.html", preload + page(main));
      await manifest(main);
      await broken();
      await manifest(main, dependency);
      assert.equal((await request(port, "/")).text, preload + page(main));
      await write("index.html", page(main));
      const home = await request(port, "/");
      assert.equal(home.text, page(main));
      assert.equal(home.headers["cache-control"], "no-cache");
      assert.equal((await request(port, "/" + old)).status, 404, "a previous file on disk is no longer public");
      const loaded = await request(port, "/" + main);
      assert.equal(loaded.status, 200);
      assert.match(required(loaded.headers["cache-control"]), /private.*immutable/);
      assert.equal((await request(port, "/" + dependency)).status, 200);
      for (const invalid of ["../server.js", "client/../main-12345678.js", "client/main-12345678.js.map", "client/sub/other-12345678.js",
        "client\\\\main-12345678.js", "client/no-hash.js", "ui/main.ts", null, main, old]) {
        await manifest(main, invalid);
        await broken();
      }
      await manifest(dependency);
      await broken();
      await write("client.json", "[");
      await broken();
      assert.equal((await request(port, "/api/state")).status, 200, "API routing does not depend on the client build");
      assert.equal((await request(port, "/other")).status, 404);
      await manifest(main, dependency);
      assert.equal((await request(port, "/")).text, page(main));
    }, root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function checkPublicResourceContract() {
  // Pages load resources through HTML, generated links, Lab images, module imports and
  // workers. Scan every public text file for static-looking paths instead
  // of enumerating loaders: each referenced path must be public, and each public
  // file must be referenced by another public file or be an entry page.
  const files = new Set([...PUBLIC_STATIC_FILES, ...await clientScripts(ROOT_DIR)]);
  const entryPages = new Set([
    "index.html",
    "liquid-glass-lab.html",
    "control-gallery.html",
    "layered-acrylic-lab.html",
  ]);
  const staticPath = /["'`(]((?:\.{1,2}\/)*(?:[\w-]+\/)*[\w.-]+\.(?:m?ts|js|css|html|png|jpe?g|svg|json|ttf))["'`)]/g;
  const referenced = new Set<string>();
  for (const file of [...files].filter((name) => /\.(?:html|js|m?ts|css)$/.test(name))) {
    // Scan the code the browser receives. Type-only imports, including import("...") in
    // a type expression, do not request a public resource.
    const source = await fs.readFile(resource(file), "utf8");
    const text = isTypeScript(file) ? stripTypeScriptTypes(source, { mode: "strip" })
      : file.endsWith(".css") ? source.replace(/\/\*[\s\S]*?\*\//g, "") : source;
    // Page scripts resolve against the page root; a worker resolves against its own URL, and so
    // does a module's import (client chunks, lib/*.mts and the helper pages' modules), while its
    // other paths resolve against the page.
    const ownBase = path.posix.dirname(file);
    const base = /-worker\.mts$/.test(file) ? ownBase : "";
    const isModule = file.startsWith("client/") || file.endsWith(".mts")
      || ["liquid-glass-lab.ts", "control-gallery.ts", "layered-acrylic-lab.ts"].includes(file);
    for (const match of text.matchAll(staticPath)) {
      const reference = match[1];
      const imported = isModule && /\b(?:from|import)\s*\(?\s*$/.test(text.slice(Math.max(0, match.index - 12), match.index));
      const resolved = path.posix.normalize(path.posix.join(imported ? ownBase : base, reference));
      referenced.add(resolved);
      assert.ok(files.has(resolved), `${file} loads a path missing from the public allowlist: ${resolved}`);
    }
  }
  for (const file of files) {
    assert.ok(referenced.has(file) || entryPages.has(file), `Public file is not loaded by any public page or script: ${file}`);
  }
  // A missing public file is an I/O failure, not a silent 404 fallback.
  const serveStatic = createStaticFileServer({ rootDir: ROOT_DIR, files: ["missing-public-file.js"] });
  const { request: get, response } = routeIO("GET");
  await assert.rejects(serveStatic(get, response, new URL("http://localhost/missing-public-file.js")), { code: "ENOENT" });
}

async function checkLanMode() {
  const addresses = Object.values(os.networkInterfaces()).flatMap(items => items ?? [])
    .filter((address) => address.family === "IPv4" && !address.internal)
    .map((address) => address.address);
  await withServer(undefined, async ({ port, server }) => {
    assert.equal(tcpAddress(server).address, "127.0.0.1");
    for (const address of addresses) {
      assertError(await request(port, "/api/state", { host: `${address}:${port}` }), 403, "forbidden_host");
    }
  });
  for (const value of ["0", "true", "2"]) {
    await withServer(value, async ({ server }) => assert.equal(tcpAddress(server).address, "127.0.0.1"));
  }
  await withServer("1", async ({ port, server, lanAddresses, listenHost }) => {
    assert.equal(listenHost, "0.0.0.0");
    assert.equal(tcpAddress(server).address, "127.0.0.1");
    assert.deepEqual(new Set(lanAddresses), new Set(addresses));
    for (const address of addresses) {
      const host = `${address}:${port}`;
      assert.equal((await request(port, "/api/state", { host })).status, 200);
      assert.equal((await request(port, "/api/dictionaries", {
        method: "POST", host, origin: `http://${host}`, contentType: "application/json", body: { name: "LAN debug check" },
      })).status, 201);
    }
    assertError(await request(port, "/api/state", { host: `evil.example:${port}` }), 403, "forbidden_host");
    if (!addresses.length) {
      console.log("No non-internal IPv4 address: skipped only address-dependent assertions in spec 1a.");
    }
  });
}

async function main() {
  requireSqliteRuntime("HTTP access check");
  await checkPublicResourceContract();
  await checkTypeScriptStripping();
  await checkClientRefresh();
  await withServer(undefined, async ({ port, server, repository, expectedErrors }) => {
    assert.equal(tcpAddress(server).address, "127.0.0.1");
    await checkHosts(port);
    await checkWrites(port);
    await checkStaticResources(port);
    await checkEntryPaths(port, repository);
    const invalid = expectedErrors.length;
    await checkRequestBodies(port, repository);
    for (const error of expectedErrors.splice(invalid)) assert.equal(record(error).status, 400, String(error));
    const start = expectedErrors.length;
    await checkEntryApi(port);
    await checkAutosaveApi(port);
    await checkConfigApi(port);
    const refusals = new Set(["source_binding_conflict", "entry_not_found", "entry_id_not_allowed",
      "corpus_item_not_found", "corpus_item_linked", "invalid_entry_payload", "invalid_corpus_payload", "invalid_autosave_payload",
      "query_cursor_stale"]);
    for (const error of expectedErrors.splice(start)) {
      const { code } = record(error);
      assert.ok(typeof code === "string" && refusals.has(code), String(error));
    }
  });
  await checkLanMode();
  console.log("HTTP Host, Origin, media type, JSON payload, static allowlist, TypeScript stripping and LAN debug checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
