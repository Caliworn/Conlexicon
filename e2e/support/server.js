// Starts a Conlexicon server for one test: its own temporary data directory holding the
// generated stress dictionary, on a port the system picks. stop() ends the process and removes
// the directory, so a test never touches data/ or a server the developer is running.
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { DICTIONARY_ID, generateStressDictionary } = require("../../scripts/generate-stress-dictionary");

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
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited with code ${code} before listening:\n${output}`));
    });
  });
}

async function startServer({ entryCount }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-e2e-"));
  await generateStressDictionary({ dataDir, entryCount });
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: "0", CONLEXICON_DATA_DIR: dataDir, CONLEXICON_LAN_DEBUG: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let url;
  try {
    url = await waitForListening(child);
  } catch (error) {
    child.kill();
    await exited;
    await fs.rm(dataDir, { recursive: true, force: true });
    throw error;
  }

  return {
    url,
    dataDir,
    dictionaryId: DICTIONARY_ID,
    async stop() {
      child.kill();
      await exited;
      await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

module.exports = { startServer };
