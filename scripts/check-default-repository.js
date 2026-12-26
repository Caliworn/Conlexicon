const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT_DIR = path.resolve(__dirname, "..");

function availablePort() {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function requestJson(port, method, pathname, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? "" : JSON.stringify(body);
    const request = http.request({
      hostname: "127.0.0.1",
      port,
      path: pathname,
      method,
      headers: {
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        try {
          resolve({
            status: response.statusCode,
            body: text && response.headers["content-type"]?.includes("application/json") ? JSON.parse(text) : text || null,
          });
        } catch (error) {
          reject(new Error(`Invalid JSON response from ${method} ${pathname}: ${text}\n${error.message}`));
        }
      });
    });
    request.on("error", reject);
    if (payload) {
      request.write(payload);
    }
    request.end();
  });
}

// Only the warning test runs this entry in an isolated child. Drive the
// unmodified startup source with a local environment fixture. Check the
// requested bind before the real socket opens, with no LAN flag in the
// process environment and no wildcard listener, even temporarily.
async function testWarningOnLoopback() {
  const { compileFunction } = require("node:vm");
  const { createRequire } = require("node:module");
  const filename = path.join(ROOT_DIR, "server.js");
  const entry = compileFunction(await fs.readFile(filename, "utf8"), ["require", "__dirname", "process"], { filename });
  assert.equal(process.env.CONLEXICON_LAN_DEBUG, "");
  assert.ok(process.env.CONLEXICON_DATA_DIR && process.env.PORT);
  const listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function listenOnLoopback(port, host, ready) {
    assert.equal(host, "0.0.0.0");
    return listen.call(this, port, "127.0.0.1", () => {
      assert.equal(this.address().address, "127.0.0.1");
      ready();
    });
  };
  entry(createRequire(filename), ROOT_DIR, { env: { ...process.env, CONLEXICON_LAN_DEBUG: "1" } });
}

function startServer({ dataDir, port, testWarning = false }) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      CONLEXICON_DATA_DIR: dataDir,
      PORT: String(port),
      CONLEXICON_LAN_DEBUG: "",
    };
    const command = testWarning ? [__filename, "--warning-on-loopback"] : ["server.js"];
    const child = spawn(process.execPath, command, {
      cwd: ROOT_DIR,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      stopServer(child).finally(() => {
        reject(new Error(`Server did not start on port ${port}.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      });
    }, 8000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      if (!settled && stdout.includes(`http://localhost:${port}`)) {
        settled = true;
        clearTimeout(timeout);
        resolve({ child, stdout: () => stdout, stderr: () => stderr });
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("exit", (code, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      reject(new Error(`Server exited before startup. code=${code} signal=${signal}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) {
      resolve();
      return;
    }
    const timeout = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function withTempDataDir(prefix, fn) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    await fn(dataDir);
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true });
  }
}

async function checkSqliteServer() {
  await withTempDataDir("conlexicon-sqlite-server-", async (dataDir) => {
    const port = await availablePort();
    const server = await startServer({ dataDir, port });
    try {
      assert.match(server.stdout(), /\(sqlite repository\)/);

      const malformedHost = await requestJson(port, "GET", "/api/state", undefined, { Host: "[invalid" });
      assert.equal(malformedHost.status, 403);
      assert.equal(malformedHost.body.error.code, "forbidden_host");

      let response = await requestJson(port, "GET", "/api/state");
      assert.equal(response.status, 200);
      assert.equal(response.body.activeDictionaryId, "");
      assert.deepEqual(response.body.dictionaries, []);

      response = await requestJson(port, "POST", "/api/dictionaries", {
        name: "SQLite startup check",
        language: "test",
        description: "created by scripts/check-default-repository.js",
      });
      assert.equal(response.status, 201);
      assert.ok(response.body.id);

      const dictionaryPath = path.join(dataDir, "dictionaries", `${response.body.id}.sqlite`);
      await fs.access(dictionaryPath);

      response = await requestJson(port, "GET", "/api/state");
      assert.equal(response.status, 200);
      assert.equal(response.body.activeDictionaryId, response.body.dictionaries[0].id);
      assert.equal(response.body.dictionaries[0].id, response.body.activeDictionaryId);
    } finally {
      await stopServer(server.child);
      await assert.rejects(requestJson(port, "GET", "/api/state"), { code: "ECONNREFUSED" });
    }
  });
}

async function checkLanDebugStartup() {
  await withTempDataDir("conlexicon-lan-startup-", async (dataDir) => {
    const port = await availablePort();
    const server = await startServer({ dataDir, port, testWarning: true });
    try {
      assert.equal((await requestJson(port, "GET", "/api/state")).status, 200);
      assert.match(server.stdout(), new RegExp(`Conlexicon running at http://localhost:${port} \\(sqlite repository\\)`));
      assert.match(server.stderr(), /LAN DEBUG: .*Any device on the LAN can read and write this data directory\. Use a temporary CONLEXICON_DATA_DIR\./);
    } finally {
      await stopServer(server.child);
      await assert.rejects(requestJson(port, "GET", "/api/state"), { code: "ECONNREFUSED" });
    }
  });
}

async function main() {
  await checkSqliteServer();
  await checkLanDebugStartup();
  console.log("SQLite server startup check passed.");
}

if (require.main === module) {
  const run = process.argv[2] === "--warning-on-loopback" ? testWarningOnLoopback : main;
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  checkSqliteServer,
};
