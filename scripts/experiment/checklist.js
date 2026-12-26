#!/usr/bin/env node
// Compare Playwright's list reporter by (spec file, complete title). Line
// numbers can move. Duplicate, missing and retried cases must stay visible.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { parseArgs, stripVTControlCharacters } = require("node:util");

const split = file => stripVTControlCharacters(fs.readFileSync(file, "utf8")).split(/\r?\n/);
function inventory(file) {
  const cases = new Map();
  let total;
  for (const text of split(file)) {
    const check = text.match(/^Total: (\d+) tests? in /);
    if (check) total = Number(check[1]);
    const match = text.match(/^\s+(.+\.spec\.js):(\d+):(\d+) › (.+)$/);
    if (!match) continue;
    const [, spec, line, , title] = match;
    const key = spec + " › " + title;
    assert.ok(!cases.has(key), "Duplicate " + key);
    cases.set(key, { spec, title, line: Number(line) });
  }
  assert.equal(cases.size, total, "Incomplete Playwright inventory " + file);
  return cases;
}

function readRun(file, cases) {
  if (!file) return;
  for (const text of split(file)) {
    // The Windows list reporter outside VS Code or Windows Terminal
    // uses "ok" / "x" even when stdout is redirected to a file.
    const match = text.match(/^\s+(ok|x|[✓✘-])\s+\d+\s+(?:e2e[\\/])?(.+\.spec\.js):(\d+):\d+ › (.+?)(?: \((?:[\d.]+[hms]+)\))?\s*$/);
    if (!match) continue;
    const [, mark, spec, line, title] = match;
    const key = spec + " › " + title;
    const item = cases.get(key);
    assert.ok(item, "Unknown result " + key);
    assert.equal(item.line, Number(line), "Different checkout " + key);
    assert.ok(!item.result, "Repeated result " + key);
    item.result = mark === "-" ? "skipped" : mark === "✓" || mark === "ok" ? "passed" : "failed";
  }
  for (const item of cases.values()) item.result ??= "unreported";
}

// Changes within BASE 5d49d83. Each action and business assertion remains.
// The tests using the imported letter segments share a fixture helper.
function migration(item) {
  if (item.spec === "entry-list.spec.js") {
    if (item.title.startsWith("a failed entry query ›")) return "sort-menu";
    if (/had to wait its turn|changed count when it is changed back/.test(item.title)) return "controlled-clock";
    if (item.title.startsWith("a list with a segment for each letter ›")) return "fixture-ready";
  }
  return "unchanged";
}

function counts(items, field) {
  const result = {};
  for (const item of items) {
    const value = item[field];
    if (value) result[value] = (result[value] ?? 0) + 1;
  }
  return result;
}

const { values } = parseArgs({ options: {
  "base-list": { type: "string" }, "vue-list": { type: "string" },
  "base-log": { type: "string" }, "vue-log": { type: "string" },
  out: { type: "string" }, help: { type: "boolean" },
} });
if (values.help || !values["base-list"] || !values["vue-list"]) {
  console.log("node scripts/experiment/checklist.js --base-list base.txt --vue-list vue.txt [--base-log base.log --vue-log vue.log --out cases.json]");
  if (!values.help) process.exitCode = 1;
} else {
  const original = inventory(values["base-list"]);
  const current = inventory(values["vue-list"]);
  readRun(values["base-log"], original);
  readRun(values["vue-log"], current);
  const items = [];
  for (const key of new Set([...original.keys(), ...current.keys()])) {
    const base = original.get(key), vue = current.get(key);
    const change = !base ? "new" : !vue ? "missing" : migration(base);
    const { spec, title } = base || vue;
    items.push({ spec, title, change, baseLine: base?.line, vueLine: vue?.line, base: base?.result, vue: vue?.result });
  }
  const summary = {
    original: original.size, current: current.size, changes: counts(items, "change"),
    base: counts(items, "base"), vue: counts(items, "vue"),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (values.out) fs.writeFileSync(values.out, JSON.stringify({ summary, items }, null, 2) + "\n", { flag: "wx" });
  if (summary.changes.missing || (values["vue-log"] && summary.vue.passed !== current.size)) process.exitCode = 1;
}
