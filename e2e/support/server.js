// Starts a Conlexicon server for one test: its own temporary data directory holding the
// generated stress dictionary, on a port the system picks. stop() ends the process and removes
// the directory, so a test never touches data/ or a server the developer is running.
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");

const ROOT = path.resolve(__dirname, "..", "..");
const STARTUP_TIMEOUT_MS = 15000;

function waitForListening(child) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      reject(new Error(`Server did not start within ${STARTUP_TIMEOUT_MS} ms:\n${output}`));
    }, STARTUP_TIMEOUT_MS);
    const onData = (chunk) => {
      output += chunk;
      const match = output.match(/running at (http:\/\/localhost:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    };
    child.stdout.setEncoding("utf8").on("data", onData);
    child.stderr.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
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
async function startServer({ entryCount, rootDir = ROOT, port = 0 }) {
  const local = createRequire(path.join(rootDir, "package.json"));
  const { DICTIONARY_ID, generateStressDictionary } = local("./scripts/generate-stress-dictionary");
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-e2e-"));
  let child;
  let closed;
  let cleanup;
  async function stop() {
    cleanup ??= (async () => {
      if (child) {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await closed;
      }
      await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    })();
    return cleanup;
  }
  try {
    const start = performance.now();
    await generateStressDictionary({ dataDir, entryCount });
    const ready = performance.now();
    child = spawn(process.execPath, ["server.js"], {
      cwd: rootDir,
      env: { ...process.env, PORT: String(port), CONLEXICON_DATA_DIR: dataDir, CONLEXICON_LAN_DEBUG: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    closed = new Promise((resolve) => child.once("close", resolve));
    const url = await waitForListening(child);
    const timings = { generate: ready - start, listen: performance.now() - ready };
    return { url, dataDir, dictionaryId: DICTIONARY_ID, timings, closed, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

module.exports = { startServer };
