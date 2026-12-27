#!/usr/bin/env node
import { record, records } from "./test-assertions.mts";
// Run the comparison CLI against both Playwright list reporter formats.
// These are parser fixtures only. Release counts come from actual runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "conlexicon-compare-"));
try {
  function put(name: string, text: string) {
    fs.writeFileSync(path.join(directory, name), text);
  }
  function run(tool: "summary" | "checklist", ...args: string[]) {
    const file = path.join(import.meta.dirname, "experiment", tool + ".mts");
    const result = spawnSync(process.execPath, [file, ...args], { cwd: directory, encoding: "utf8" });
    if (result.error) throw result.error;
    return result;
  }

  const original = "entry-list.spec.js:42:1 › query › 索引";
  const migrated = original.replace(".js:42:", ".ts:52:");
  const added = "vue.spec.ts:8:3 › title with (parentheses)";
  put("base.list", "Listing tests:\r\n  " + original + "\r\nTotal: 1 test in 1 file\r\n");
  put("vue.list", "Listing tests:\n  " + migrated + "\n  " + added + "\nTotal: 2 tests in 2 files\n");
  put("base.log", "  x   1 e2e\\" + original + " (41ms)\r\n");
  const windows = "  ok  1 e2e\\" + migrated + " (1.3s)\r\n";
  const linux = "  \x1b[32m✓\x1b[39m  2 e2e/" + added + " (2.1s)\n";
  const list = (log: string) => {
    put("vue.log", log);
    return run("checklist", "--base-list", "base.list", "--vue-list", "vue.list",
      "--base-log", "base.log", "--vue-log", "vue.log");
  };
  const full = list(windows + linux);
  assert.equal(full.status, 0, full.stderr || full.stdout);
  assert.deepEqual(JSON.parse(full.stdout), {
    original: 1, current: 2, changes: { unchanged: 1, new: 1 }, base: { failed: 1 }, vue: { passed: 2 },
  });
  const incomplete = list(linux);
  assert.equal(incomplete.status, 1);
  assert.equal(record(record(JSON.parse(incomplete.stdout)).vue).unreported, 1);
  const skipped = list(windows.replace("ok", "-") + linux);
  assert.equal(skipped.status, 1);
  assert.equal(record(record(JSON.parse(skipped.stdout)).vue).skipped, 1);
  const failed = list(windows + linux.replace("✓", "✘"));
  assert.equal(failed.status, 1);
  assert.equal(record(record(JSON.parse(failed.stdout)).vue).failed, 1);
  assert.match(list(windows + linux + linux).stderr, /Repeated result/);
  assert.match(list(windows.replace(":52:", ":65:") + linux).stderr, /Different checkout/);

  // Classify the original Vue change once, even though its title is also
  // present in both the JS and TS versions of today's test suite.
  const query = "entry-list.spec.js:7:1 › a failed entry query › retry";
  const vueCase = added.replace(".ts:", ".js:");
  put("old.list", "  " + query + "\nTotal: 1 test in 1 file\n");
  put("js.list", "  " + query + "\n  " + vueCase + "\nTotal: 2 tests in 2 files\n");
  put("ts.list", "  " + query.replace(".js:", ".ts:") + "\n  " + added + "\nTotal: 2 tests in 2 files\n");
  function changes(base: string, current: string) {
    const report = run("checklist", "--base-list", base, "--vue-list", current);
    assert.equal(report.status, 0, report.stderr);
    return record(JSON.parse(report.stdout)).changes;
  }
  assert.deepEqual(changes("old.list", "ts.list"), { "sort-menu": 1, new: 1 });
  assert.deepEqual(changes("js.list", "ts.list"), { unchanged: 2 });

  const rest = {
    suite: "lifetime", kind: "vue", action: "rest", entryCount: 60, counts: { read: 1, write: 2 },
    observers: { ResizeObserver: { targets: 7, detached: 0 }, MutationObserver: { targets: 3, detached: 1 } },
  };
  const trials = [60, 31, 40, 90].map(heap => JSON.stringify({ ...rest, heap }));
  put("observations.jsonl", trials.join("\n") + "\n");
  const summary = run("summary", directory);
  assert.equal(summary.status, 0, summary.stderr);
  const samples = records(record(JSON.parse(summary.stdout)).samples);
  assert.equal(samples.length, 1);
  assert.deepEqual(samples[0].heap, { n: 4, min: 31, max: 90, median: 50 });
  assert.equal(record(samples[0].detachedTargets).max, 1);
  assert.equal(record(samples[0].apiCalls).min, 3);

  // Reads picked up by a list observer include supporting lookups.
  // Never count a locate, detail or link response as another page.
  const mixed = [
    { suite: "windows", mode: "entry", reads: [
      { endpoint: "entries" }, { endpoint: "entries/:id" }, { endpoint: "entries/:id/location" },
    ] },
    { suite: "windows", mode: "corpus", reads: [
      { endpoint: "corpus/items" }, { endpoint: "corpus/items" }, { endpoint: "corpus/items/test/links" },
    ] },
    { suite: "groups", reads: [
      { path: "root-groups/location" }, { path: "root-groups" }, { path: "root-groups/r-b010/entries" },
    ] },
  ];
  put("observations.jsonl", mixed.map(row => JSON.stringify({
    ...row, kind: "vue", action: "first", ms: 10,
  })).join("\n") + "\n");
  const queries = run("summary", directory);
  assert.equal(queries.status, 0, queries.stderr);
  const pages = records(record(JSON.parse(queries.stdout)).samples);
  assert.deepEqual(pages.map(row => record(row.windows).median), [1, 2, 2]);
  assert.deepEqual(pages.map(row => record(row.listReads).median), [3, 3, 3]);

  console.log("Experiment inventory, list reads and lifetime summary checks passed.");
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
