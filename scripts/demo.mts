#!/usr/bin/env node
// Run production servers with disposable generated dictionaries. Never
// inherit the data, port or LAN settings of an existing instance.
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type { TestServer } from "./test-server.mts";
import { preVueGenerator, startServer } from "./test-server.mts";

const BASE = "5d49d83d623735b76a49775bd945eefed68ebaae";

// Only --pair needs Git and tar. Read a fixed revision from the clone in
// the current directory. Never switch its branch, use its working tree,
// follow a remote or copy anything but these tracked source assets.
function exportBaseline(directory: string) {
  let archive: Buffer;
  try {
    archive = execFileSync("git", [
      "--no-replace-objects", "--git-dir=" + path.resolve(".git"),
      "archive", "--format=tar", BASE, "--",
      "package.json", "server.js", "scripts/generate-stress-dictionary.js",
      "lib", "app", "assets", "app.js", "boot.ts", "index.html",
      "styles.css", "theme-classic.css", "theme-layered-glass.css", "theme-liquid-glass.css",
      "control-gallery.html", "control-gallery.ts", "layered-acrylic-lab.html", "layered-acrylic-lab.ts",
      "liquid-glass-lab.html", "liquid-glass-lab.ts",
    ], {
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
      maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new Error("Run --pair from a complete Conlexicon clone with Git and commit " + BASE);
  }
  try {
    execFileSync("tar", ["-xf", "-"], { cwd: directory, input: archive, stdio: ["pipe", "ignore", "pipe"] });
  } catch {
    throw new Error("Could not extract the baseline. Use Git Bash or Linux Bash with tar on PATH.");
  }
}

interface Demo { label: string; server: TestServer }
async function withDemos(
  { entries, pair = false, port = 0 }: { entries: number; pair?: boolean; port?: number },
  use: (servers: readonly Demo[]) => Promise<void>,
) {
  const servers: Demo[] = [];
  let directory: string | undefined;
  async function launch(label: string, baselineDir?: string, port = 0) {
    const server = await startServer({
      entryCount: entries, port, rootDir: baselineDir,
      historicalGenerator: baselineDir ? preVueGenerator(baselineDir) : undefined,
    });
    servers.push({ label, server });
    const response = await fetch(server.url);
    if (!response.ok) throw new Error(await response.text());
    await response.body?.cancel();
  }
  try {
    if (pair) {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-baseline-"));
      exportBaseline(directory);
    }
    await launch("Conlexicon Vue 3", undefined, port);
    if (directory) await launch("Conlexicon BASE " + BASE.slice(0, 7), directory);
    await use(servers);
  } finally {
    try {
      await Promise.all(servers.map(({ server }) => server.stop()));
    } finally {
      if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    port: { type: "string", default: "0" },
    entries: { type: "string", default: "60" },
    pair: { type: "boolean" },
    help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("npm run demo -- [--entries 60] [--port 0] [--pair]");
    console.log("--pair also starts the original version from local Git history on a second automatic port.");
    return;
  }
  if (!/^\d+$/.test(values.port) || Number(values.port) > 65535) throw new Error("Expected --port 0 to 65535");
  if (!/^[1-9]\d*$/.test(values.entries) || !Number.isSafeInteger(Number(values.entries))) {
    throw new Error("Expected a positive --entries count");
  }

  const stopped = Promise.withResolvers<"stop">();
  for (const event of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(event, () => stopped.resolve("stop"));

  await withDemos({ entries: Number(values.entries), pair: values.pair, port: Number(values.port) }, async servers => {
    for (const { label, server } of servers) {
      console.log(label + "   " + server.url);
      console.log("Temporary SQLite demo (" + values.entries + " entries)   " + server.dataDir);
    }
    console.log("Press Ctrl+C to stop and remove the temporary dictionaries. Export any edits you want to keep first.");
    const reason = await Promise.race([stopped.promise, ...servers.map(({ server }) => server.closed)]);
    if (reason !== "stop" && reason) throw new Error("A demo server stopped with code " + reason);
  });
}

export { startServer, withDemos };

if (import.meta.main) main().catch((error: unknown) => {
  console.error(error instanceof Error && error.message || error);
  process.exitCode = 1;
});
