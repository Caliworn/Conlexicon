// Starts a Conlexicon server for one test: its own temporary data directory holding the
// generated stress dictionary, on a port the system picks. stop() ends the process and removes
// the directory, so a test never touches data/ or a server the developer is running.
import type { ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { ROOT } from "./data-directories.mts";
import { readBuild, verifyServer } from "../lib/build-files.mts";

const STARTUP_TIMEOUT_MS = 15000;

type ServerProcess = ChildProcessByStdio<null, Readable, Readable>;
export type Generator = Pick<typeof import("./generate-stress-dictionary.mts"), "DICTIONARY_ID" | "generateStressDictionary">;

// Use the target's own schema. Historical comparisons explicitly supply
// that version's generator. A broken current build must fail here.
async function builtGenerator(rootDir: string): Promise<Generator> {
  await verifyServer(rootDir, await readBuild(rootDir));
  return createRequire(path.join(rootDir, "package.json"))("./dist/server/generate-stress-dictionary.mjs");
}

export function preVueGenerator(rootDir: string): Generator {
  return createRequire(path.join(rootDir, "package.json"))("./scripts/generate-stress-dictionary.js");
}

function waitForListening(child: ServerProcess) {
  return new Promise<{ url: string; output: string }>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      reject(new Error(`Server did not start within ${STARTUP_TIMEOUT_MS} ms:\n${output}`));
    }, STARTUP_TIMEOUT_MS);
    const onData = (chunk: string) => {
      output += chunk;
      const match = output.match(/running at (http:\/\/localhost:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ url: match[1], output });
      }
    };
    child.stdout.setEncoding("utf8").on("data", onData);
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited with code ${code} before listening:\n${output}`));
    });
  });
}

// The comparison driver runs this same helper against each checkout. Never
// accept a data directory from the caller or inherit a server's LAN setting.
export type TestServer = Awaited<ReturnType<typeof startServer>>;

async function startServer({ entryCount, rootDir = ROOT, port = 0, historicalGenerator }: {
  entryCount: number;
  rootDir?: string;
  port?: number;
  historicalGenerator?: Generator;
}) {
  const { DICTIONARY_ID, generateStressDictionary } = historicalGenerator ?? await builtGenerator(rootDir);
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-e2e-"));
  let child: ServerProcess;
  let closed: Promise<number | null>;
  let cleanup: Promise<void> | undefined;
  let url: string;
  let restarting = false;
  async function closeChild() {
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
  async function stop() {
    cleanup ??= (async () => {
      await closeChild();
      await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    })();
    return cleanup;
  }
  async function launch() {
    child = spawn(process.execPath, ["server.js"], {
      cwd: rootDir,
      env: { ...process.env, PORT: String(port), CONLEXICON_DATA_DIR: dataDir, CONLEXICON_LAN_DEBUG: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    closed = new Promise((resolve) => child.once("close", resolve));
    const listening = await waitForListening(child);
    url = listening.url;
    return listening.output;
  }
  // Start a different process against this fixture's same temporary files.
  // Never reuse a port that is still held by the previous process.
  async function restart() {
    if (cleanup || restarting) throw new Error("Cannot restart a stopped or restarting test server");
    restarting = true;
    try {
      await closeChild();
      if (cleanup) throw new Error("Test server stopped");
      await launch();
    } finally {
      restarting = false;
    }
  }
  try {
    const start = performance.now();
    // Exactly zero exercises a true first run with an empty directory.
    if (entryCount !== 0) await generateStressDictionary({ dataDir, entryCount });
    const ready = performance.now();
    const output = await launch();
    const timings = { generate: ready - start, listen: performance.now() - ready };
    // Keep a failed cache setup visible alongside the initial measurement.
    // SQLite and type-stripping warnings from Node are unrelated to the cache.
    const cacheWarning = output.match(/^Compile cache unavailable,.*$/m)?.[0];
    return {
      get url() { return url; }, get closed() { return closed; },
      dataDir, dictionaryId: entryCount === 0 ? "" : DICTIONARY_ID, timings, cacheWarning, restart, stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export { startServer };
