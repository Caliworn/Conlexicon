#!/usr/bin/env node
// Statistical summary of the timed workloads. Retain the source JSONL for
// request timing, cursor errors, geometry, instance and worker diagnostics.
const fs = require("node:fs");
const path = require("node:path");

function stats(values) {
  const x = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!x.length) return undefined;
  const mid = Math.floor(x.length / 2);
  return { n: x.length, median: x.length % 2 ? x[mid] : (x[mid - 1] + x[mid]) / 2, min: x[0], max: x.at(-1) };
}

function summarize(directory) {
  const file = path.join(directory, "observations.jsonl");
  const groups = new Map(), errors = [], ordering = [];
  for (const line of fs.readFileSync(file, "utf8").trim().split(/\r?\n/)) {
    const row = JSON.parse(line);
    if (row.action === "error") errors.push(row);
    if (row.suite === "ordering" && row.action !== "error") ordering.push(row);
    if (row.suite === "lifetime" && row.action !== "error") {
      row.apiCalls = Object.values(row.counts).reduce((sum, n) => sum + n, 0);
      row.resizeTargets = row.observers.ResizeObserver.targets;
      row.mutationTargets = row.observers.MutationObserver.targets;
      row.detachedTargets = Object.values(row.observers).reduce((sum, observer) => sum + observer.detached, 0);
    } else if (!Number.isFinite(row.ms)) continue;
    const { suite, kind, entryCount, action, mode, parent, busy } = row;
    const key = JSON.stringify({ suite, kind, entryCount, action, mode, parent, busy });
    if (!groups.has(key)) groups.set(key, []);
    if (row.reads) {
      // The collection probes also observe details, links and locations.
      // Keep total reads separate from root, derived, entry and corpus pages.
      row.listReads = row.reads.length;
      row.windows = row.reads.filter(read =>
        /^(entries|corpus\/items|root-groups(?:\/[^/]+\/entries)?)$/.test(read.endpoint ?? read.path)
      ).length;
    }
    if (row.requests instanceof Array) row.conflicts = row.requests.filter(r => r.status === 409).length;
    if (!row.overlap) delete row.overlapMs;
    groups.get(key).push(row);
  }
  const metrics = [
    "ms", "nodeMs", "requests", "onWire", "totalBody", "transfer", "visible", "cards", "nodes", "mounted", "windows", "listReads",
    "longTasks", "longestTask", "frameMedian", "frameP95", "frameMax", "blanks", "loadingFrames", "peakCards",
    "apiCalls", "elements", "jsEventListeners", "documentEvents", "windowEvents", "heap", "embedder",
    "workers", "surfaces", "mapped", "blobs", "raf", "animations", "overlaid", "detached",
    "resizeTargets", "mutationTargets", "detachedTargets",
    "dispatchMs", "transportMs", "afterResponseMs", "destinationMs",
    "offset", "drift", "heightDrift", "written", "conflicts", "overlapMs",
  ];
  const samples = [];
  for (const [key, rows] of groups) {
    const result = JSON.parse(key);
    for (const field of metrics) result[field] = stats(rows.map(r => r[field]));
    for (const field of ["same", "stillVisible", "reloaded", "overlap", "verified", "selected", "newVersion"]) {
      if (typeof rows[0][field] === "boolean") result[field] = rows.filter(r => r[field]).length;
    }
    samples.push(result);
  }
  return { errors, samples, ordering };
}

if (process.argv.length !== 3) {
  console.error("node scripts/experiment/summary.js .tmp/experiment/<run>");
  process.exitCode = 1;
} else {
  const data = summarize(process.argv[2]);
  console.log(JSON.stringify(data, null, 2));
  if (data.errors.length) process.exitCode = 1;
}
