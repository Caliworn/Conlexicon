#!/usr/bin/env node
// Exercise the exact temporary server used for browser tests, the experiment
// comparison and npm run demo. All paths below belong to this process.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { api } = require("../e2e/support/app");
const { startServer } = require("../e2e/support/server");

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-check-demo-"));
  const temp = path.join(root, "demos");
  // Node also uses the OS temporary directory for compiled modules.
  // Keep the real cache enabled, outside the server cleanup assertion.
  process.env.NODE_COMPILE_CACHE = path.join(root, "compiler");
  const unused = path.join(temp, "unused");
  process.env.TMP = process.env.TEMP = process.env.TMPDIR = temp;
  process.env.CONLEXICON_DATA_DIR = unused;
  try {
    await fs.mkdir(temp);
    const server = await startServer({ entryCount: 60 });
    try {
      assert.equal(path.dirname(server.dataDir), temp);
      assert.ok(server.timings.listen > 0 && server.timings.generate > 0);
      const read = async () => {
        const response = await fetch(server.url + "/api/state");
        assert.ok(response.ok);
        const state = await response.json();
        assert.equal(state.activeDictionaryId, server.dictionaryId);
        assert.equal(state.dictionaries[0].summary.entryCount, 60);
      };
      await read();
      const page = await fetch(server.url);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /src="client\/main-[\w-]+\.js"/);
      // Occupied ports must stop and remove only the failed second fixture.
      const port = Number(new URL(server.url).port);
      await assert.rejects(startServer({ entryCount: 1, port }), /EADDRINUSE/);
      assert.deepEqual(await fs.readdir(temp), [path.basename(server.dataDir)]);
      await read();
      const pathToDictionary = "/api/dictionaries/" + server.dictionaryId;
      await api(server, "PUT", pathToDictionary + "/docs", { markdown: "original demo is writable" });
      assert.equal((await api(server, "GET", pathToDictionary)).docs.markdown, "original demo is writable");
    } finally {
      await Promise.all([server.stop(), server.stop()]);
    }
    assert.deepEqual(await fs.readdir(temp), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log("Generated demo, port isolation and cleanup checks passed.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
