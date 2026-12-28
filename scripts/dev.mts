#!/usr/bin/env node
// Use only the inputs and server version from a successful child. Loading
// product modules here would keep the first build's asset list cached.
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import * as path from "node:path";
import type { build } from "./build.mts";

type BuildResult = Awaited<ReturnType<typeof build>>;

function buildOnce(root: string) {
  return new Promise<BuildResult>((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/build-entry.mts"], {
      cwd: root, stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    let published: BuildResult | undefined;
    child.once("message", (message: BuildResult) => { published = message; });
    child.once("error", reject);
    child.once("close", code => {
      if (code === 0 && published) resolve(published);
      else reject(new Error("Build failed. Waiting for changes."));
    });
  });
}

export async function watchBuilds(root: string, ready: (restart: boolean) => void,
  failed: (error: unknown) => void, signal?: AbortSignal) {
  let timer: NodeJS.Timeout | undefined;
  let building = false;
  let pending = false;
  let previous: string | undefined;
  let inputs: Set<string> | undefined;

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 100);
  }

  async function rebuild() {
    if (building) {
      pending = true;
      return;
    }
    building = true;
    // New inputs can appear mid-build or while repairing a failed build.
    inputs = undefined;
    try {
      const result = await buildOnce(root);
      inputs = new Set(result.inputs);
      ready(previous !== result.version);
      previous = result.version;
    } catch (error) {
      failed(error);
    } finally {
      building = false;
      if (pending && !signal?.aborted) {
        pending = false;
        schedule();
      }
    }
  }

  signal?.addEventListener("abort", () => clearTimeout(timer), { once: true });
  for (const directory of ["", "scripts"]) {
    watch(path.join(root, directory), { signal }, (_, name) => {
      if (!name || (inputs ? inputs.has(path.posix.join(directory, name)) : /\.(?:m?ts|js|json|html|css)$/.test(name))) schedule();
    });
  }
  for (const directory of ["app", "ui", "lib", "assets"]) {
    watch(path.join(root, directory), { recursive: true, signal }, schedule);
  }
  await rebuild();
}

if (import.meta.main) {
  await watchBuilds(path.resolve(import.meta.dirname, ".."),
    restart => console.log(restart ? "Run npm start in a separate terminal. If already running, restart it before refreshing." : "Refresh the page."),
    error => console.error(error instanceof Error ? error.message : error));
}
