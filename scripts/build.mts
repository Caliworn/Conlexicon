#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { isBuiltin } from "node:module";
import { BUILD_FILE, CLIENT_DIR, SERVER_DIR } from "../lib/build-paths.mts";
import { ROOT, assertBuildTarget } from "./data-directories.mts";

// Never empty dist/ or replace a directory. Refuse links at every output
// level, even for a nested path such as lib/vendor or assets/fonts.
function outputDirectory(directory: string) {
  let parent = ROOT;
  for (const part of directory.split("/")) {
    parent = path.join(parent, part);
    const stat = fs.lstatSync(parent, { throwIfNoEntry: false });
    if (!stat) fs.mkdirSync(parent);
    else if (!stat.isDirectory()) throw new Error("Expected a real build directory: " + parent);
  }
  return parent;
}

function removeOldChunks(directory: string, current: Record<string, string>, pattern: RegExp, prefix = "") {
  const dir = path.join(ROOT, directory);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = prefix + entry.name;
    if (entry.isFile() && pattern.test(file) && !Object.hasOwn(current, file)) fs.unlinkSync(path.join(dir, entry.name));
  }
}

async function compile(stage: string) {
  // Load the Vue compiler in the same production mode as the Vite CLI.
  process.env.NODE_ENV = "production";
  const { build } = await import("vite");
  const { default: client } = await import("../vite.config.mts");
  const { NODE_ENTRIES } = await import("./build-inputs.mts");
  const { checkServerNames } = await import("../lib/build-files.mts");
  const common = { root: ROOT, configFile: false, envDir: false, publicDir: false, logLevel: "warn" } as const;
  await build({
    ...common, ...client,
    build: { ...client.build, outDir: path.join(stage, CLIENT_DIR) },
  });
  await build({
    ...common,
    build: {
      ssr: true,
      target: "node22.18",
      outDir: path.join(stage, SERVER_DIR),
      emptyOutDir: false,
      rolldownOptions: {
        input: NODE_ENTRIES,
        preserveEntrySignatures: "strict",
        output: { format: "es", entryFileNames: "[name].mjs", chunkFileNames: "chunk-[hash:8].mjs", keepNames: true },
      },
    },
    plugins: [{
      name: "conlexicon-node",
      generateBundle(_, bundle) {
        checkServerNames(Object.keys(bundle));
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") this.error("Unexpected Node asset " + chunk.fileName);
          for (const name of [...chunk.imports, ...chunk.dynamicImports]) {
            if (!isBuiltin(name) && !Object.hasOwn(bundle, name)) this.error("External runtime dependency " + name);
          }
        }
      },
    }],
  });
}

async function publish(stage: string, source: string) {
  const { SERVER_CHUNK, checkServerNames, digest } = await import("../lib/build-files.mts");
  const { CLIENT_SCRIPT, PUBLIC_STATIC_FILES, clientScripts, readClientPage } = await import("../lib/static-server.mts");
  const scripts = await clientScripts(stage);
  await readClientPage(path.join(stage, CLIENT_DIR), scripts);
  const serverFiles = fs.readdirSync(path.join(stage, SERVER_DIR)).sort();
  checkServerNames(serverFiles);
  function install(directory: string, files: string[]) {
    const hashes: Record<string, string> = {};
    for (const name of files) {
      const file = directory + "/" + name;
      const from = path.join(stage, file);
      const to = path.join(ROOT, file);
      outputDirectory(path.posix.dirname(file));
      hashes[name] = digest(fs.readFileSync(from));
      fs.renameSync(from, to);
    }
    return hashes;
  }
  const server = install(SERVER_DIR, serverFiles);
  const client = install(CLIENT_DIR, [...PUBLIC_STATIC_FILES, ...scripts, "client.json"]);
  removeOldChunks(SERVER_DIR, server, SERVER_CHUNK);
  removeOldChunks(CLIENT_DIR + "/client", client, CLIENT_SCRIPT, "client/");
  // This is the only completion marker. Never publish it for a partial build.
  const marker = path.join(stage, BUILD_FILE);
  const bootstrap = digest(fs.readFileSync(path.join(ROOT, "server.js")));
  fs.writeFileSync(marker, JSON.stringify({ source, bootstrap, server, client }) + "\n");
  fs.renameSync(marker, path.join(ROOT, BUILD_FILE));
  console.log(`Conlexicon build ready: ${CLIENT_DIR}/ + ${SERVER_DIR}/ (${source.slice(0, 12)})`);
}

async function main() {
  const data = [path.join(ROOT, "data")];
  if (process.env.CONLEXICON_DATA_DIR) data.push(path.resolve(process.env.CONLEXICON_DATA_DIR));
  for (const directory of [SERVER_DIR, CLIENT_DIR]) {
    for (const protectedPath of data) await assertBuildTarget(path.join(ROOT, directory), protectedPath);
  }
  // Only the output paths and directory protections may run before this
  // point. Even a syntax error in a shared model must invalidate the build.
  outputDirectory(SERVER_DIR);
  fs.rmSync(path.join(ROOT, BUILD_FILE), { force: true });
  const { sourceDigest } = await import("./build-inputs.mts");
  const source = sourceDigest(ROOT);
  const stage = fs.mkdtempSync(path.join(outputDirectory(".tmp"), "build-"));
  try {
    await compile(stage);
    if (sourceDigest(ROOT) !== source) throw new Error("Sources changed during build. Run npm run build again.");
    await publish(stage, source);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error("Conlexicon build failed.", error);
  process.exitCode = 1;
});
