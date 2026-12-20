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
// Usage: node scripts/benchmark-cold-start.js --baseline <dir> [--current <dir>] [--runs 15] [--entries 1000]
// <dir> is a checkout or export of that version (for example git archive <commit> | tar -x -C <dir>).
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("@playwright/test");
const { generateStressDictionary } = require("./generate-stress-dictionary");

function parseArgs(argv) {
  const options = { current: path.resolve(__dirname, ".."), runs: 15, entries: 1000 };
  for (let index = 2; index < argv.length; index += 2) {
    const [name, value] = [argv[index].replace(/^--/, ""), argv[index + 1]];
    if (!["baseline", "current", "runs", "entries"].includes(name) || value === undefined) {
      throw new Error(`Unknown or incomplete option: ${argv[index]}`);
    }
    options[name] = ["runs", "entries"].includes(name) ? Number(value) : path.resolve(value);
  }
  if (!options.baseline) {
    throw new Error("Pass --baseline <dir>: a checkout or export of the baseline commit.");
  }
  return options;
}

function startServer(root, dataDir) {
  const started = performance.now();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, PORT: "0", CONLEXICON_DATA_DIR: dataDir, CONLEXICON_LAN_DEBUG: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
      const match = output.match(/running at (http:\/\/localhost:\d+)/);
      if (match) {
        resolve({
          url: match[1],
          startMs: performance.now() - started,
          stop: () => new Promise((done) => { child.once("exit", done); child.kill(); }),
        });
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    child.once("exit", (code) => reject(new Error(`Server in ${root} exited with ${code}:\n${output}`)));
  });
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

async function timeFirstCard(browser, root, url) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.addInitScript(recordEntryListReady);
    await page.goto(url);
    await page.waitForFunction(() => window.__entryListReady !== undefined);
    if (errors.length) throw new Error(`${root}: the page threw ${errors.map((error) => error.message).join("; ")}`);
    return await page.evaluate(() => window.__entryListReady);
  } finally {
    await context.close();
  }
}

async function measure(browser, root, entries) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-cold-start-"));
  try {
    await generateStressDictionary({ dataDir, entryCount: entries });
    const server = await startServer(root, dataDir);
    try {
      const coldStart = await timeFirstCard(browser, root, server.url);
      const reopen = await timeFirstCard(browser, root, server.url);
      return { coldStart, reopen, serverStart: server.startMs };
    } finally {
      await server.stop();
    }
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

function quantile(sorted, q) {
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
}

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const [q1, median, q3] = [0.25, 0.5, 0.75].map((q) => quantile(sorted, q).toFixed(1));
  return `median ${median} ms, quartiles ${q1}–${q3} ms, range ${sorted[0].toFixed(1)}–${sorted.at(-1).toFixed(1)} ms`;
}

async function main() {
  const options = parseArgs(process.argv);
  const versions = [["baseline", options.baseline], ["current", options.current]];
  const results = { baseline: [], current: [] };
  const browser = await chromium.launch({ channel: "msedge", headless: true });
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
  console.log(`Edge ${browser.version()}, ${options.entries} entries, ${options.runs} runs per version`);
  for (const [label, key] of [["Cold start", "coldStart"], ["Reopen", "reopen"], ["Server start", "serverStart"]]) {
    const [baseline, current] = [results.baseline, results.current].map((runs) => runs.map((run) => run[key]));
    console.log(label);
    console.log(`  baseline    ${summary(baseline)}`);
    console.log(`  current     ${summary(current)}`);
    console.log(`  difference  ${summary(current.map((value, run) => value - baseline[run]))}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
