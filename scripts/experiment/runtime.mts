#!/usr/bin/env node
// Assemble a local runtime from the production asset list and the Node
// entry's actual imports. No recursive project copy, data or node_modules.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createRequire, isBuiltin, stripTypeScriptTypes } from "node:module";
import ts from "typescript";
import { CLIENT_DIR, PUBLIC_STATIC_FILES, clientScripts, readClientPage } from "../../lib/static-server.mts";
import { BUILD_FILE, SERVER_DIR, readBuild, verifyServer } from "../../lib/build-files.mts";
import { requireCurrentBuild, verifyClient } from "../build-inputs.mts";
import packageInfo from "../../package.json" with { type: "json" };

const root = path.resolve(import.meta.dirname, "../..");

// Resolve what the Node loader actually runs. Declaration-only dependencies
// can point at development tools that do not belong in an offline package.
export function runtimeDependencies(name: string, source: string) {
  const script = name.endsWith(".mts") ? stripTypeScriptTypes(source, { mode: "strip" }) : source;
  return ts.preProcessFile(script, true, true).importedFiles.map(item => item.fileName);
}

async function serverFiles() {
  const sources = new Set([
    "scripts/demo.mts", "scripts/test-server.mts", "scripts/generate-stress-dictionary.mts",
    "scripts/data-directories.mts",
  ]);
  for (const name of sources) {
    const file = path.join(root, name);
    const resolve = createRequire(file).resolve;
    const source = await fs.readFile(file, "utf8");
    for (const fileName of runtimeDependencies(name, source)) {
      if (isBuiltin(fileName)) continue;
      if (!fileName.startsWith(".")) throw new Error("Non-local runtime dependency " + fileName);
      const relative = path.relative(root, resolve(fileName)).split(path.sep).join("/");
      if (!sources.has(relative) && !/^lib\/[\w-]+\.mts$/.test(relative)) {
        throw new Error("Unexpected runtime import " + relative);
      }
      sources.add(relative);
    }
  }
  return sources;
}

async function copyRegular(source: string, destination: string, name: string) {
  const from = path.join(source, name);
  const to = path.join(destination, name);
  if (!(await fs.lstat(from)).isFile()) throw new Error("Expected a regular file " + name);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
}

export async function copyClient(source: string, destination: string) {
  // Read the copied manifest so a concurrent watch build cannot change the
  // set of files between validation and copying. Check the finished entry
  // with the same rules as the first page served by the HTTP server.
  await copyRegular(source, destination, CLIENT_DIR + "/client.json");
  const scripts = await clientScripts(destination);
  for (const name of [...PUBLIC_STATIC_FILES, ...scripts]) {
    await copyRegular(source, destination, CLIENT_DIR + "/" + name);
  }
  await readClientPage(path.join(destination, CLIENT_DIR), scripts);
}

export async function prepareRuntime(parent: string) {
  const source = await requireCurrentBuild(root);
  const files = await serverFiles();
  for (const family of ["charis", "noto-sans", "noto-sans-mono"]) files.add("assets/fonts/" + family + "/OFL.txt");
  files.add("lib/vendor/markdown-it.LICENSE");
  files.add("THIRD_PARTY_NOTICES.md");

  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, "conlexicon-vue-"));
  try {
    await copyRegular(root, directory, BUILD_FILE);
    await copyRegular(root, directory, "server.js");
    const build = await readBuild(directory);
    for (const name of Object.keys(build.server)) await copyRegular(root, directory, SERVER_DIR + "/" + name);
    if (build.source !== source) throw new Error("Build changed while packaging. Run npm run package:local again.");
    await verifyServer(directory, build);
    await copyClient(root, directory);
    await verifyClient(directory, build);
    for (const name of files) await copyRegular(root, directory, name);
    const { name, description, scripts: { demo, start } } = packageInfo;
    await fs.writeFile(path.join(directory, "package.json"),
      JSON.stringify({ name, description, private: true, scripts: { demo, start } }, null, 2) + "\n");
    await fs.copyFile(path.join(root, "docs/VUE3_OFFLINE.md"), path.join(directory, "README.md"));
    return directory;
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (import.meta.main) {
  prepareRuntime(path.join(root, ".tmp")).then(directory => {
    console.log("Prepared local Conlexicon runtime");
    console.log(directory);
  }).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
