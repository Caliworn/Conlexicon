#!/usr/bin/env node
// Keep the CLI independent of the product, Vite and the compiler driver.
// A syntax error in any of those files must leave no valid completion marker.
import * as fs from "node:fs";
import * as path from "node:path";
import { assertBuildTarget } from "./directory-guards.mts";

export const ROOT = path.resolve(import.meta.dirname, "..");
const installed = { client: "dist/conlexicon", server: "dist/server", marker: "build.json" };

// Never empty dist/ or write through a link, including nested asset paths.
export function outputDirectory(directory: string) {
  let parent = ROOT;
  for (const part of directory.split("/")) {
    parent = path.join(parent, part);
    const stat = fs.lstatSync(parent, { throwIfNoEntry: false });
    if (!stat) fs.mkdirSync(parent);
    else if (!stat.isDirectory()) throw new Error("Expected a real build directory: " + parent);
  }
  return parent;
}

export async function runBuild() {
  try {
    const data = [path.join(ROOT, "data")];
    if (process.env.CONLEXICON_DATA_DIR) data.push(path.resolve(process.env.CONLEXICON_DATA_DIR));
    // These installed paths must be safe even if the source layout fails to load.
    for (const dir of [installed.server, installed.client]) {
      for (const target of data) await assertBuildTarget(path.join(ROOT, dir), target);
    }
    fs.rmSync(path.join(outputDirectory(installed.server), installed.marker), { force: true });
    // A changed layout must never redirect writes outside the paths checked above.
    const layout = await import("../lib/build-paths.mts");
    if (layout.CLIENT_DIR !== installed.client || layout.SERVER_DIR !== installed.server
      || layout.BUILD_FILE !== installed.server + "/" + installed.marker) {
      throw new Error("Build paths differ from the protected output layout.");
    }
    const { build } = await import("./build.mts");
    const result = await build();
    // Only the watcher opens an IPC channel. Do not publish source paths in dist/.
    process.send?.(result);
  } catch (error) {
    console.error("Conlexicon build failed.", error);
    process.exitCode = 1;
  }
}

if (import.meta.main) void runBuild();
