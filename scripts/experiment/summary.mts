#!/usr/bin/env node
import { record, records } from "../test-assertions.mts";
// Statistical summary of the timed workloads. Retain the source JSONL for
// request timing, cursor errors, geometry, instance and worker diagnostics.
import fs from "node:fs";
import path from "node:path";

function stats(values: unknown[]) {
  const x = values.filter((value): value is number => Number.isFinite(value)).sort((a, b) => a - b);
  if (!x.length) return undefined;
  const mid = Math.floor(x.length / 2);
  return { n: x.length, median: x.length % 2 ? x[mid] : (x[mid - 1] + x[mid]) / 2, min: x[0], max: x.at(-1) };
}

function summarize(directory: string) {
  const file = path.join(directory, "observations.jsonl");
  const groups = new Map<string, Record<string, unknown>[]>(), errors = [], ordering = [];
  for (const line of fs.readFileSync(file, "utf8").trim().split(/\r?\n/)) {
    const row = record(JSON.parse(line));
    if (row.action === "error") errors.push(row);
    if (row.suite === "ordering" && row.action !== "error") ordering.push(row);
    if (row.suite === "lifetime" && row.action !== "error") {
      const observers = record(row.observers);
      row.apiCalls = Object.values(record(row.counts)).reduce<number>((sum, n) => sum + Number(n), 0);
      row.resizeTargets = record(observers.ResizeObserver).targets;
      row.mutationTargets = record(observers.MutationObserver).targets;
      row.detachedTargets = records(Object.values(observers)).reduce((sum, observer) => sum + Number(observer.detached), 0);
    } else if (!Number.isFinite(row.ms)) continue;
    const { suite, kind, entryCount, action, mode, parent, busy } = row;
    const key = JSON.stringify({ suite, kind, entryCount, action, mode, parent, busy });
    const group = groups.get(key) ?? [];
    if (row.reads) {
      // The collection probes also observe details, links and locations.
      // Keep total reads separate from root, derived, entry and corpus pages.
      const reads = records(row.reads);
      row.listReads = reads.length;
      row.windows = reads.filter(read =>
        /^(entries|corpus\/items|root-groups(?:\/[^/]+\/entries)?)$/.test(String(read.endpoint ?? read.path))
      ).length;
    }
    if (row.requests instanceof Array) row.conflicts = records(row.requests).filter(r => r.status === 409).length;
    if (!row.overlap) delete row.overlapMs;
    group.push(row);
    groups.set(key, group);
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
    const result = record(JSON.parse(key));
    for (const field of metrics) result[field] = stats(rows.map(r => r[field]));
    for (const field of ["same", "stillVisible", "reloaded", "overlap", "verified", "selected", "newVersion"]) {
      if (typeof rows[0][field] === "boolean") result[field] = rows.filter(r => r[field]).length;
    }
    samples.push(result);
  }
  return { errors, samples, ordering };
}

if (process.argv.length !== 3) {
  console.error("node scripts/experiment/summary.mts .tmp/experiment/<run>");
  process.exitCode = 1;
} else {
  const data = summarize(process.argv[2]);
  console.log(JSON.stringify(data, null, 2));
  if (data.errors.length) process.exitCode = 1;
}
