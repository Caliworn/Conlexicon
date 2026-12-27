#!/usr/bin/env node
// Exercise the offline tree in isolation. Both the generator and the HTTP
// server must be able to run there with just the Node executable.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { copyClient, prepareRuntime, runtimeDependencies } = require("./experiment/runtime.mts");
const { CLIENT_DIR: clientDir } = require("../lib/static-server.mts");

async function check(directory) {
  const local = require("node:module").createRequire(path.join(directory, "package.json"));
  const packageInfo = local("./package.json");
  assert.ok(!packageInfo.dependencies && !packageInfo.devDependencies);
  const paths = await fs.readdir(directory, { recursive: true });
  assert.ok(paths.every(name => !/(^|[\\/])(?:node_modules|\.git|data|\.env|ui|app)(?:[\\/]|$)|\.(?:sqlite|vue|map)$/i.test(name)));
  const {
    PUBLIC_STATIC_FILES, CLIENT_DIR, clientScripts, FIRST_PAINT_SCRIPTS, FIRST_PAINT_CACHE, prepareFirstPaintScript,
  } = local("./lib/static-server.mts");
  const ready = JSON.parse(await fs.readFile(path.join(directory, CLIENT_DIR, FIRST_PAINT_CACHE), "utf8"));
  for (const file of FIRST_PAINT_SCRIPTS) {
    const source = await fs.readFile(path.join(directory, file), "utf8");
    assert.deepEqual(ready[file], prepareFirstPaintScript(source), "the offline copy can serve the current " + file);
  }
  const { startServer } = local("./e2e/support/server.js");
  const app = await startServer({ entryCount: 60, rootDir: directory });
  try {
    const scripts = await clientScripts(directory);
    const get = file => fetch(new URL(file, app.url));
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
    const workspace = await (await get(endpoint)).json();
    assert.equal(workspace.docs.markdown, markdown);
    await app.restart();
    const exported = await (await get("/api/export?dictionaryId=" + app.dictionaryId)).json();
    assert.equal(exported.entries.length, 60);
    assert.equal(exported.docs.markdown, markdown);
  } finally {
    await app.stop();
  }
}

async function checkAssembly() {
  assert.deepEqual(runtimeDependencies("test.mts", [
    'import type { Helper } from "./development.mts";',
    'export type { Result } from "./response.mts";',
    'import { run } from "./runtime.mts";',
    'import "./init.mts";',
    'run();',
  ].join("\n")), ["./runtime.mts", "./init.mts"]);
  assert.deepEqual(runtimeDependencies("test.js", 'require("./entry.mts")'), ["./entry.mts"]);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-client-copy-"));
  try {
    const source = path.join(root, "source");
    const client = path.join(source, clientDir);
    const main = "client/main-12345678.js";
    await fs.mkdir(path.join(client, "client"), { recursive: true });
    await fs.writeFile(path.join(client, "client.json"), JSON.stringify([main]));
    await fs.writeFile(path.join(client, main), "export {};");
    const writeEntry = name => fs.writeFile(path.join(client, "index.html"), `<script type="module" src="${name}"></script>`);
    await writeEntry("client/main-previous.js");
    await assert.rejects(copyClient(source, path.join(root, "mixed")), /Mismatched client files/);
    await writeEntry(main);
    await fs.writeFile(path.join(client, main), "");
    await assert.rejects(copyClient(source, path.join(root, "empty")), /Mismatched client files/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function main() {
  await checkAssembly();
  const directory = await prepareRuntime(os.tmpdir());
  try {
    await check(directory);
    console.log("Offline package, static resources, SQLite update, restart and export passed on " + process.version + ".");
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
