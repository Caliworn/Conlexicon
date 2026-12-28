#!/usr/bin/env node
// Assemble a local runtime from the two verified build manifests.
// Never traverse the checkout or follow a dependency into its sources.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CLIENT_DIR, PUBLIC_STATIC_FILES, clientScripts, readClientPage } from "../../lib/static-server.mts";
import { BUILD_FILE, SERVER_DIR, SERVER_ENTRIES, readBuild, verifyServer } from "../../lib/build-files.mts";
import { requireCurrentBuild, verifyClient } from "../build-inputs.mts";
import packageInfo from "../../package.json" with { type: "json" };

const root = path.resolve(import.meta.dirname, "../..");

async function copyRegular(source: string, destination: string, name: string, target = name) {
  const from = path.join(source, name);
  const to = path.join(destination, target);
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
    const assets = path.join(directory, CLIENT_DIR);
    for (const family of ["charis", "noto-sans", "noto-sans-mono"]) {
      await copyRegular(root, assets, "assets/fonts/" + family + "/OFL.txt");
    }
    await copyRegular(root, assets, "lib/vendor/markdown-it.LICENSE");
    await copyRegular(root, directory, "THIRD_PARTY_NOTICES.md");
    await copyRegular(root, directory, "docs/VUE3_OFFLINE.md", "README.md");
    const { name, description, scripts: { demo, start } } = packageInfo;
    await fs.writeFile(path.join(directory, "package.json"),
      JSON.stringify({ name, description, private: true, scripts: { demo, start } }, null, 2) + "\n");
    // Resolve the actual package graph in a clean process. Preloading the
    // entries does not start a server, generate a dictionary or run a demo.
    const preload = SERVER_ENTRIES.flatMap(name => ["--require", "./" + SERVER_DIR + "/" + name]);
    await promisify(execFile)(process.execPath, ["--no-experimental-strip-types", ...preload, "--eval", ""], {
      cwd: directory, timeout: 15000,
    });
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
