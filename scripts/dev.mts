#!/usr/bin/env node
// Watch only build inputs. Each run gets a fresh configuration and plugin
// graph. Build requests are serialized, including edits made during a build.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

let timer: NodeJS.Timeout | undefined;
let building = false;
let pending = false;
let previous: string | undefined;
let inputs: Set<string> | undefined;

async function rebuild() {
  if (building) {
    pending = true;
    return;
  }
  building = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ["scripts/build-entry.mts"], { cwd: ROOT, stdio: "inherit" });
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve() : reject(new Error("Build failed. Waiting for changes.")));
    });
    // The first build may fail to parse a product module. Keep watching
    // without importing those modules until a complete build is ready.
    const { buildInputs } = await import("./build-inputs.mts");
    const { readBuild, serverVersion } = await import("../lib/build-files.mts");
    inputs = new Set(buildInputs(ROOT));
    const version = serverVersion(await readBuild(ROOT));
    console.log(previous === version ? "Refresh the page." : "Run npm start in a separate terminal. If already running, restart it before refreshing.");
    previous = version;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  } finally {
    building = false;
    if (pending) {
      pending = false;
      schedule();
    }
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(rebuild, 100);
}

for (const directory of ["", "scripts"]) {
  watch(path.join(ROOT, directory), (_, name) => {
    if (!name || (inputs ? inputs.has(path.posix.join(directory, name)) : /\.(?:m?ts|js|json|html|css)$/.test(name))) schedule();
  });
}
for (const directory of ["app", "ui", "lib", "assets"]) {
  watch(path.join(ROOT, directory), { recursive: true }, schedule);
}
await rebuild();
