#!/usr/bin/env node
// Watch only build inputs. Each run gets a fresh configuration and plugin
// graph. Build requests are serialized, including edits made during a build.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import * as path from "node:path";
import { ROOT, buildInputs } from "./build-inputs.mts";
import { readBuild, serverVersion } from "../lib/build-files.mts";

let timer: NodeJS.Timeout | undefined;
let building = false;
let pending = false;
let previous: string | undefined;

async function rebuild() {
  if (building) {
    pending = true;
    return;
  }
  building = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, ["scripts/build.mts"], { cwd: ROOT, stdio: "inherit" });
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve() : reject(new Error("Build failed. Waiting for changes.")));
    });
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

const inputs = new Set(buildInputs(ROOT));
for (const directory of ["", "scripts"]) {
  watch(path.join(ROOT, directory), (_, name) => {
    if (!name || inputs.has(path.posix.join(directory, name))) schedule();
  });
}
for (const directory of ["app", "ui", "lib", "assets"]) {
  watch(path.join(ROOT, directory), { recursive: true }, schedule);
}
await rebuild();
