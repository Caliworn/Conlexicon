#!/usr/bin/env node
// Exercise the offline tree in isolation. Both the generator and the HTTP
// server must be able to run there with just the Node executable.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { prepareRuntime } = require("./experiment/runtime");

async function check(directory) {
  const local = require("node:module").createRequire(path.join(directory, "package.json"));
  const packageInfo = local("./package.json");
  assert.ok(!packageInfo.dependencies && !packageInfo.devDependencies);
  const paths = await fs.readdir(directory, { recursive: true });
  assert.ok(paths.every(name => !/(^|[\\/])(?:node_modules|\.git|data|\.env|ui|app)(?:[\\/]|$)|\.(?:sqlite|vue|map)$/i.test(name)));
  const { PUBLIC_STATIC_FILES, CLIENT_DIR, clientScripts } = local("./lib/static-server.mts");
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

async function main() {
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
