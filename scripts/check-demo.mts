#!/usr/bin/env node
import type { ApiResponse } from "../lib/api-contract.mts";
// Exercise the exact temporary server used for browser tests, the experiment
// comparison and npm run demo. All paths below belong to this process.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { requireCurrentBuild } from "./build-inputs.mts";
import { api, exportDictionary, getDictionary } from "./test-api.mts";

await requireCurrentBuild();
const { startServer, withDemos }: typeof import("./demo.mts") =
  createRequire(import.meta.url)("../dist/server/demo.mjs");

// This additional integration check requires a complete Git clone.
// A source tarball still runs the normal single-server check.
async function checkPair(temp: string) {
  const head = () => execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const expected = head();
  const cwd = process.cwd();
  try {
    await withDemos({ entries: 60, pair: true }, async servers => {
      assert.equal(servers.length, 2);
      const [{ server: vue }, { server: base }] = servers;
      assert.notEqual(base.url, vue.url);
      assert.notEqual(base.dataDir, vue.dataDir);
      assert.equal(path.dirname(base.dataDir), temp);
      assert.equal(path.dirname(vue.dataDir), temp);
      assert.match(await (await fetch(vue.url)).text(), /src="client\/main-[\w-]{8}\.js"/);
      assert.match(await (await fetch(base.url)).text(), /src="app\.js"/);
      assert.equal(base.dictionaryId, vue.dictionaryId);
      const original = await exportDictionary(base);
      assert.equal(original.entries.length, 60);
      assert.deepEqual(await exportDictionary(vue), original);
      const active = await fs.readdir(temp);
      const port = Number(new URL(vue.url).port);
      await assert.rejects(withDemos({ entries: 1, pair: true, port }, () => {
        throw new Error("Unexpectedly took a busy port");
      }), /EADDRINUSE/);
      assert.deepEqual((await fs.readdir(temp)).sort(), active.sort());
      const params = { id: base.dictionaryId };
      await api(vue, "PUT /api/dictionaries/:id/docs", { params, body: { markdown: "edited in Vue" } });
      assert.deepEqual(await exportDictionary(base), original);
      await api(base, "PUT /api/dictionaries/:id/docs", { params, body: { markdown: "edited in BASE" } });
      assert.equal((await exportDictionary(vue)).docs.markdown, "edited in Vue");
      assert.equal((await exportDictionary(base)).docs.markdown, "edited in BASE");
    });
    assert.equal(head(), expected);
    assert.deepEqual(await fs.readdir(temp), []);
    process.chdir(temp);
    await assert.rejects(withDemos({ entries: 60, pair: true }, () => {
      throw new Error("Unexpectedly started without a clone");
    }), /complete Conlexicon clone/);
    assert.deepEqual(await fs.readdir(temp), []);
  } finally {
    process.chdir(cwd);
  }
  console.log("Pinned baseline and Vue demo exports, write isolation and teardown passed.");
}

async function main() {
  const { values } = parseArgs({ options: { pair: { type: "boolean" } } });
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
        const state: ApiResponse<"GET /api/state"> = await response.json();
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
      await api(server, "PUT /api/dictionaries/:id/docs", {
        params: { id: server.dictionaryId }, body: { markdown: "original demo is writable" },
      });
      assert.equal((await getDictionary(server)).docs.markdown, "original demo is writable");
    } finally {
      await Promise.all([server.stop(), server.stop()]);
    }
    assert.deepEqual(await fs.readdir(temp), []);
    if (values.pair) await checkPair(temp);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log("Generated demo, port isolation and cleanup checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
