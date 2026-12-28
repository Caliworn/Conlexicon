#!/usr/bin/env node
// Exercise the offline tree in isolation. Both the generator and the HTTP
// server must be able to run there with just the Node executable.
import type { ApiResponse, DictionaryExport } from "../lib/api-contract.mts";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { copyClient, prepareRuntime } from "./experiment/runtime.mts";
import { CLIENT_DIR, PUBLIC_STATIC_FILES, clientScripts } from "../lib/static-server.mts";
import { exportDictionary, requestPath } from "./test-api.mts";

const run = promisify(execFile);

async function check(directory: string) {
  const local = createRequire(path.join(directory, "package.json"));
  const packageInfo: { dependencies?: unknown; devDependencies?: unknown } = local("./package.json");
  assert.ok(!packageInfo.dependencies && !packageInfo.devDependencies);
  const paths = await fs.readdir(directory, { recursive: true });
  for (const name of paths) {
    assert.doesNotMatch(name, /(^|[\\/])(?:node_modules|\.git|data|\.env[^\\/]*|ui|app|scripts)(?:[\\/]|$)|\.(?:sqlite|vue|map|[cm]?tsx?)$/i);
  }
  const demo = path.join(directory, "dist/server/demo.mjs");
  const generator = path.join(directory, "dist/server/generate-stress-dictionary.mjs");
  const flag = "--no-experimental-strip-types";
  const help = await run(process.execPath, [flag, demo, "--help"]);
  assert.match(help.stdout, /--pair/);
  // This is an isolated, freshly assembled package. The generator must
  // protect its real root even when invoked from another working directory.
  const protectedPath = path.join(directory, "data");
  await assert.rejects(run(process.execPath, [flag, generator, "--entries", "1", "--data", protectedPath]),
    /project's real data directory/);
  await assert.rejects(fs.stat(protectedPath), { code: "ENOENT" });
  const { startServer }: typeof import("./demo.mts") = local("./dist/server/demo.mjs");
  const app = await startServer({ entryCount: 60 });
  try {
    const scripts = await clientScripts(directory);
    const get = (file: string) => fetch(new URL(file, app.url));
    for (const license of ["lib/vendor/markdown-it.LICENSE", "assets/fonts/charis/OFL.txt",
      "assets/fonts/noto-sans/OFL.txt", "assets/fonts/noto-sans-mono/OFL.txt"]) {
      assert.ok((await fs.stat(path.join(directory, CLIENT_DIR, license))).size > 0, license);
      assert.equal((await get("/" + license)).status, 404, "packaging files stay outside the static allowlist");
    }
    const page = await get("/");
    assert.equal(page.status, 200);
    const html = await page.text();
    for (const script of scripts) assert.ok(html.includes('"' + script + '"'));
    for (const file of [...PUBLIC_STATIC_FILES, ...scripts]) {
      const response = await fetch(new URL(file, app.url), { method: "HEAD" });
      assert.equal(response.status, 200, file);
      assert.ok(Number(response.headers.get("content-length")) > 0, file);
    }
    const names = await fs.readdir(path.join(directory, CLIENT_DIR, "client"));
    assert.deepEqual(names.sort(), scripts.map(file => path.basename(file)).sort());
    const endpoint = "/api/dictionaries/" + app.dictionaryId;
    const markdown = "offline · ʃə̃";
    const saved = await fetch(new URL(endpoint + "/docs", app.url), {
      method: "PUT", headers: { "Content-Type": "application/json", Origin: new URL(app.url).origin },
      body: JSON.stringify({ docs: { markdown } }),
    });
    assert.equal(saved.status, 200);
    const workspace: ApiResponse<"GET /api/dictionaries/:id"> = await (await get(endpoint)).json();
    assert.equal(workspace.docs.markdown, markdown);
    await app.restart();
    const exported: DictionaryExport = await (await get("/api/export?dictionaryId=" + app.dictionaryId)).json();
    assert.equal(exported.entries.length, 60);
    assert.equal(exported.docs.markdown, markdown);
    const state = await requestPath(app, "POST", "/api/import?regenerateId=true", exported);
    assert.equal(state.dictionaries.length, 2);
    assert.ok(state.activeDictionaryId && state.activeDictionaryId !== app.dictionaryId);
    const imported = await exportDictionary(app, state.activeDictionaryId);
    assert.deepEqual(imported.entries, exported.entries);
    assert.equal(imported.docs.markdown, markdown);
  } finally {
    await app.stop();
  }
  // A cached generator must not mask damage to the installed files.
  await fs.unlink(generator);
  await assert.rejects(startServer({ entryCount: 1 }), /Cannot read dist\/server\/generate-stress-dictionary.mjs/);
}

async function checkAssembly() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-client-copy-"));
  try {
    const source = path.join(root, "source");
    const client = path.join(source, CLIENT_DIR);
    const main = "client/main-12345678.js";
    await fs.mkdir(path.join(client, "client"), { recursive: true });
    for (const file of PUBLIC_STATIC_FILES) {
      await fs.mkdir(path.dirname(path.join(client, file)), { recursive: true });
      await fs.writeFile(path.join(client, file), "fixture");
    }
    await fs.writeFile(path.join(client, "client.json"), JSON.stringify([main]));
    await fs.writeFile(path.join(client, main), "export {};");
    const writeEntry = (name: string) => fs.writeFile(path.join(client, "index.html"), `<script type="module" src="${name}"></script>`);
    await writeEntry("client/main-previous.js");
    await assert.rejects(copyClient(source, path.join(root, "mixed")), /Mismatched client files/);
    await writeEntry(main);
    await fs.writeFile(path.join(client, main), "");
    await assert.rejects(copyClient(source, path.join(root, "empty")), /non-empty client file/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function main() {
  await checkAssembly();
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "构典 离线包-"));
  try {
    const directory = await prepareRuntime(parent);
    await check(directory);
    console.log("Offline package, static resources, SQLite update, restart, export and reimport passed on " + process.version + ".");
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
}
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
