#!/usr/bin/env node
// The same driver, Edge build and fixture generator run against both real
// servers. Alternate checkout order across repetitions. No dev server, HMR,
// in-app test hooks or data taken from an installed dictionary.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { parseArgs } = require("node:util");
const assert = require("node:assert/strict");
const { chromium } = require("@playwright/test");
const { startServer } = require("../../e2e/support/server");

const root = path.resolve(__dirname, "../..");
const suites = {
  startup: [60, 3000, 10000],
  visual: [60],
  gallery: [60],
  windows: [3000, 10000],
  groups: [60],
  writes: [10000],
  ordering: [60],
  lifetime: [60],
};

async function stable(page) {
  // Resizing across a media query can restart font selection. Check the
  // *current* set and actual geometry over successive paints. Playwright
  // bounds the wait and surfaces any persistent layout instability.
  await page.evaluate(() => { window.comparisonGeometry = null; });
  await page.waitForFunction(() => {
    const view = document.querySelector(".view.active");
    const box = view?.getBoundingClientRect();
    const geometry = [innerWidth, innerHeight, box?.x, box?.y, box?.width, box?.height].join(",");
    const previous = window.comparisonGeometry;
    window.comparisonGeometry = geometry;
    return document.fonts.status === "loaded" && previous === geometry;
  });
}

async function settle(page) {
  await page.waitForLoadState("networkidle");
  await stable(page);
}

function paths(directory, kind) {
  const relative = kind === "vue" ? "dist/conlexicon/index.html" : "index.html";
  const html = fs.readFileSync(path.join(directory, relative), "utf8");
  if (kind === "base") {
    assert.match(html, /src="app\.js"/);
    return ["/app.js"];
  }
  const main = html.match(/src="(client\/main-[\w-]+\.js)"/)?.[1];
  assert.ok(main, "Run npm run build in the candidate checkout");
  const assets = JSON.parse(fs.readFileSync(path.join(directory, "dist/conlexicon/client.json"), "utf8"));
  assert.ok(assets.includes(main));
  return [main, ...assets.filter(asset => asset !== main)].map(asset => "/" + asset);
}

async function execute(browser, { directory, output, record, suite, kind, entryCount, round, assets, cycles }) {
  const app = await startServer({ entryCount, rootDir: directory });
  let page;
  const errors = [];
  const conflicts = [];
  const workers = new Set();
  const pathname = url => new URL(url).pathname;
  const received = new Set();
  const base = { suite, kind, entryCount, round };
  const emit = data => record({ ...base, ...data });
  try {
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    page.setDefaultTimeout(15000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", item => {
      const url = new URL(item.url());
      if (/^https?:$/.test(url.protocol) && url.origin !== new URL(app.url).origin) {
        errors.push("Unexpected external resource " + url.origin);
      }
    });
    page.on("console", msg => {
      if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource:")) errors.push(msg.text());
    });
    page.on("response", response => {
      const file = pathname(response.url());
      const params = new URL(response.url()).searchParams;
      // A real concurrent commit can invalidate the next cursor before
      // its prefetch reaches the server. Check both the code and recovery.
      if (suite === "writes" && response.status() === 409 && response.request().method() === "GET"
        && file.endsWith("/entries") && Number(params.get("windowOffset")) > 0) {
        conflicts.push(response.json().then(body => {
          if (body.error?.code !== "query_cursor_stale") errors.push(`unexpected conflict ${file}`);
        }).catch(error => errors.push(String(error))));
      } else if (response.status() >= 400) errors.push(`${response.status()} ${file}`);
      if (response.request().resourceType() === "script" || file.startsWith("/client/")) received.add(file);
    });
    page.on("worker", worker => workers.add(pathname(worker.url())));
    const go = async () => {
      received.clear();
      const response = await page.goto(app.url);
      assert.equal(response.status(), 200);
      await page.locator("#editEntryButton").waitFor();
      await page.locator("#entryList .entry-card").first().waitFor();
      assert.ok(assets.every(file => received.has(file)), "Unexpected production entry " + [...received].join(", "));
      if (kind === "vue") assert.ok(!received.has("/app.js"));
    };
    await require("./" + suite)({ app, page, go, stable, settle, emit, entryCount, output, kind, assets, workers, cycles });
    await Promise.all(conflicts);
    assert.deepEqual(errors, [], "Page, console and HTTP errors " + errors.join("\n"));
  } finally {
    try { await page?.close(); } finally { await app.stop(); }
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    base: { type: "string" }, candidate: { type: "string", default: root },
    name: { type: "string", default: String(Date.now()) },
    suite: { type: "string", default: "startup" },
    repeat: { type: "string", default: "3" },
    cycles: { type: "string", default: "6" },
    sizes: { type: "string" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("npm run compare -- [--base ../original] [--candidate .] [--name run01] [--repeat 3]");
    console.log("--suite " + Object.keys(suites).join(",") + " [--sizes 60,3000,10000]");
    console.log("--cycles 6 sets the number of visits within each lifetime run");
    return;
  }
  const tasks = values.suite.split(",");
  const repeat = Number(values.repeat);
  const cycles = Number(values.cycles);
  const sizes = values.sizes?.split(",").map(Number);
  assert.ok(!sizes || sizes.every(size => Number.isSafeInteger(size) && size > 0));
  assert.ok(/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(values.name));
  assert.ok(tasks.every(task => Object.hasOwn(suites, task)));
  assert.ok(Number.isSafeInteger(repeat) && repeat > 0);
  assert.ok(Number.isSafeInteger(cycles) && cycles > 0);
  assert.equal(new Set(tasks).size, tasks.length, "Duplicate suites");
  if (sizes) assert.equal(new Set(sizes).size, sizes.length, "Duplicate fixture sizes");
  if (tasks.includes("visual") && sizes) assert.equal(sizes.length, 1, "Use one visual fixture per output directory");
  const targets = Object.entries({ base: values.base, vue: values.candidate }).filter(([, name]) => name)
    .map(([kind, name]) => {
      const directory = path.resolve(name);
      return { kind, directory, assets: paths(directory, kind) };
    });
  const resultDir = path.join(root, ".tmp/experiment");
  fs.mkdirSync(resultDir, { recursive: true });
  const output = path.join(resultDir, values.name);
  fs.mkdirSync(output); // preserve previous samples, including failures
  const record = data => {
    fs.appendFileSync(path.join(output, "observations.jsonl"), JSON.stringify(data) + "\n");
    console.log(data.suite, data.kind, data.entryCount, data.round, data.action, data.ms ?? "");
  };
  const binary = process.env.CONLEXICON_BROWSER_BIN;
  const browser = await chromium.launch(binary ? { executablePath: binary } : { channel: "msedge" });
  try {
    const meta = {
      node: process.version, playwright: require("@playwright/test/package.json").version, engine: browser.version(),
      system: [os.platform(), os.release(), os.arch()], cpu: os.cpus()[0].model, cores: os.availableParallelism(),
      targets: targets.map(({ kind, assets }) => ({ kind, assets })), tasks, repeat, sizes, cycles: tasks.includes("lifetime") ? cycles : undefined,
      time: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(output, "environment.json"), JSON.stringify(meta, null, 2) + "\n");
    console.log(output);
    for (const suite of tasks) {
      for (const entryCount of sizes || suites[suite]) {
        for (let round = 1; round <= (["visual", "gallery"].includes(suite) ? 1 : repeat); round++) {
          const order = round % 2 ? targets : [...targets].reverse();
          for (const target of order) {
            const sample = { ...target, output, record, suite, entryCount, round, cycles };
            try {
              await execute(browser, sample);
            } catch (error) {
              record({ suite, kind: target.kind, entryCount, round, action: "error", message: String(error) });
              console.error(error);
              process.exitCode = 1;
            }
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
