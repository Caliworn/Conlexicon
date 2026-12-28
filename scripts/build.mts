#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { isBuiltin } from "node:module";
import { ROOT, outputDirectory, runBuild } from "./build-entry.mts";

function removeOldChunks(directory: string, current: Record<string, string>, pattern: RegExp, prefix = "") {
  const dir = path.join(ROOT, directory);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = prefix + entry.name;
    if (entry.isFile() && pattern.test(file) && !Object.hasOwn(current, file)) fs.unlinkSync(path.join(dir, entry.name));
  }
}

async function compile(stage: string) {
  const { CLIENT_DIR, SERVER_DIR } = await import("../lib/build-paths.mts");
  // Load the Vue compiler in the same production mode as the Vite CLI.
  process.env.NODE_ENV = "production";
  const { build } = await import("vite");
  const { default: client } = await import("../vite.config.mts");
  const { NODE_ENTRIES } = await import("./build-inputs.mts");
  // Record references independently of the installed files. A missing file
  // must not disappear from both the inventory and its validation.
  const serverImports = new Set<string>();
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
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") this.error("Unexpected Node asset " + chunk.fileName);
          for (const name of [...chunk.imports, ...chunk.dynamicImports]) {
            if (isBuiltin(name)) continue;
            if (!Object.hasOwn(bundle, name)) this.error("External runtime dependency " + name);
            serverImports.add(name);
          }
        }
      },
    }],
  });
  return [...serverImports].sort();
}

async function publish(stage: string, source: string, serverImports: string[]) {
  const { BUILD_FILE, CLIENT_DIR, SERVER_DIR } = await import("../lib/build-paths.mts");
  const { SERVER_CHUNK, checkServerNames, digest, serverVersion } = await import("../lib/build-files.mts");
  const { CLIENT_SCRIPT, PUBLIC_STATIC_FILES, clientScripts, readClientPage } = await import("../lib/static-server.mts");
  const scripts = await clientScripts(stage);
  await readClientPage(path.join(stage, CLIENT_DIR), scripts);
  const serverFiles = fs.readdirSync(path.join(stage, SERVER_DIR)).sort();
  checkServerNames(serverFiles, serverImports);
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
  const product = { source, bootstrap, server, serverImports, client };
  fs.writeFileSync(marker, JSON.stringify(product) + "\n");
  fs.renameSync(marker, path.join(ROOT, BUILD_FILE));
  console.log(`Conlexicon build ready: ${CLIENT_DIR}/ + ${SERVER_DIR}/ (${source.slice(0, 12)})`);
  return serverVersion(product);
}

export async function build() {
  const { buildInputs, sourceDigest } = await import("./build-inputs.mts");
  const inputs = buildInputs(ROOT);
  const source = sourceDigest(ROOT, inputs);
  const stage = fs.mkdtempSync(path.join(outputDirectory(".tmp"), "build-"));
  try {
    const serverImports = await compile(stage);
    if (sourceDigest(ROOT) !== source) throw new Error("Sources changed during build. Run npm run build again.");
    const version = await publish(stage, source, serverImports);
    return { inputs, version };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) void runBuild();
