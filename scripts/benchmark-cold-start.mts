#!/usr/bin/env node
// Times the cold start of two versions of Conlexicon in headless Edge at 1280x800: from navigation
// start to the frame after the first entry card is in the list. Each run starts the version's
// server on its own fresh copy of the generated stress dictionary and opens it twice in separate
// browser contexts. Only the server caches survive the second visit, not the browser HTTP cache.
// The server's own start, from spawning node server.js to its
// "running at" line, is timed apart: the page timing begins after it. An uncaught error in the page
// fails the run. The versions alternate, and which one goes first swaps every round. Reports the
// median and quartiles of each version and of the paired differences (current minus baseline, one
// pair per round), for all three timings.
//
// Usage: node scripts/benchmark-cold-start.mts --baseline <dir> [--current <dir>] [--runs 15] [--entries 1000]
// <dir> is a checkout or export of that version (for example git archive <commit> | tar -x -C <dir>).
import path from "node:path";
import { chromium, type Browser } from "@playwright/test";
import { startServer } from "./test-server.mts";
import { required } from "./test-assertions.mts";

declare global {
  interface Window { __entryListReady?: number }
}

function parseArgs(argv: string[]) {
  const options = { baseline: "", current: path.resolve(import.meta.dirname, ".."), runs: 15, entries: 1000 };
  for (let index = 2; index < argv.length; index += 2) {
    const [name, value] = [argv[index].replace(/^--/, ""), argv[index + 1]];
    if ((name !== "baseline" && name !== "current" && name !== "runs" && name !== "entries") || value === undefined) {
      throw new Error(`Unknown or incomplete option: ${argv[index]}`);
    }
    if (name === "runs" || name === "entries") {
      const count = Number(value);
      if (!Number.isSafeInteger(count) || count < 1) throw new Error("--" + name + " requires a positive integer");
      options[name] = count;
    } else options[name] = path.resolve(value);
  }
  if (!options.baseline) {
    throw new Error("Pass --baseline <dir>: a checkout or export of the baseline commit.");
  }
  return options;
}

// Runs in the page before its scripts: the frame after the first entry card appears.
function recordEntryListReady() {
  const observer = new MutationObserver(() => {
    if (document.querySelector("#entryList .entry-card")) {
      observer.disconnect();
      requestAnimationFrame(() => { window.__entryListReady = performance.now(); });
    }
  });
  observer.observe(document, { subtree: true, childList: true });
}

async function timeFirstCard(browser: Browser, root: string, url: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.addInitScript(recordEntryListReady);
    await page.goto(url);
    await page.waitForFunction(() => window.__entryListReady !== undefined);
    if (errors.length) throw new Error(`${root}: the page threw ${errors.map((error) => error.message).join("; ")}`);
    return required(await page.evaluate(() => window.__entryListReady));
  } finally {
    await context.close();
  }
}

const warned = new Set<string>();

async function measure(browser: Browser, root: string, entries: number) {
  const server = await startServer({ entryCount: entries, rootDir: root });
  try {
    if (server.cacheWarning && !warned.has(root)) {
      warned.add(root);
      console.warn(root, server.cacheWarning);
    }
    const coldStart = await timeFirstCard(browser, root, server.url);
    const reopen = await timeFirstCard(browser, root, server.url);
    return { coldStart, reopen, serverStart: server.timings.listen };
  } finally {
    await server.stop();
  }
}

function quantile(sorted: number[], q: number) {
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
}

function summary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const [q1, median, q3] = [0.25, 0.5, 0.75].map((q) => quantile(sorted, q).toFixed(1));
  return `median ${median} ms, quartiles ${q1}–${q3} ms, range ${sorted[0].toFixed(1)}–${sorted[sorted.length - 1].toFixed(1)} ms`;
}

async function main() {
  const options = parseArgs(process.argv);
  const versions = [["baseline", options.baseline], ["current", options.current]] as const;
  type Measurement = Awaited<ReturnType<typeof measure>>;
  const results: Record<"baseline" | "current", Measurement[]> = { baseline: [], current: [] };
  const binary = process.env.CONLEXICON_BROWSER_BIN;
  const browser = await chromium.launch(binary ? { executablePath: binary } : { channel: "msedge" });
  const engine = binary && !/msedge/i.test(binary) ? "Chromium" : "Edge";
  try {
    // One unrecorded run each, so the first recorded run does not pay for warming the disk.
    for (const [, root] of versions) await measure(browser, root, options.entries);
    for (let run = 0; run < options.runs; run += 1) {
      for (const [name, root] of run % 2 ? [...versions].reverse() : versions) {
        results[name].push(await measure(browser, root, options.entries));
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`${engine} ${browser.version()}, ${options.entries} entries, ${options.runs} runs per version`);
  for (const [label, key] of [["Cold start", "coldStart"], ["Reopen", "reopen"], ["Server start", "serverStart"]] as const) {
    const [baseline, current] = [results.baseline, results.current].map((runs) => runs.map((run) => run[key]));
    console.log(label);
    console.log(`  baseline    ${summary(baseline)}`);
    console.log(`  current     ${summary(current)}`);
    console.log(`  difference  ${summary(current.map((value, run) => value - baseline[run]))}`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
