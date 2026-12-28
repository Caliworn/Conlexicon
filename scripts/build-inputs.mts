// Shared by the builder, watcher and tests. Keep this usable in a built
// source checkout with no npm dependencies and no Git metadata.
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { BUILD_HELP, InvalidBuild, digest, readBuild, verifyServer, type ProductBuild } from "../lib/build-files.mts";
import { CLIENT_DIR, PUBLIC_STATIC_FILES, clientScripts, readClientPage } from "../lib/static-server.mts";
import { ROOT } from "./data-directories.mts";

export { ROOT };
export const NODE_ENTRIES = {
  server: "lib/server.mts",
  demo: "scripts/demo.mts",
  "generate-stress-dictionary": "scripts/generate-stress-dictionary.mts",
};

export function sourceName(file: string) {
  return file.startsWith("lib/vendor/") ? file : file.replace(/\.(m?)js$/, ".$1ts");
}

export function buildInputs(root: string) {
  const files = new Set([
    ...PUBLIC_STATIC_FILES.map(sourceName), "server.js", "workbench.ts", "package.json", "package-lock.json",
    "tsconfig.json", "tsconfig.base.json", "tsconfig.browser.json", "tsconfig.server.json", "tsconfig.worker.json", "tsconfig.vue.json",
    ...Object.values(NODE_ENTRIES), "scripts/test-server.mts",
    "vite.config.mts", "scripts/build-entry.mts", "scripts/build.mts", "scripts/build-inputs.mts",
    "scripts/data-directories.mts", "scripts/directory-guards.mts",
  ]);
  for (const directory of ["app", "ui", "lib"]) {
    const base = path.join(root, directory);
    for (const file of fs.readdirSync(base, { recursive: true, withFileTypes: true })) {
      if (file.isFile() && /\.(?:m?ts|vue|json)$/.test(file.name)) {
        files.add(path.relative(root, path.join(file.parentPath, file.name)).split(path.sep).join("/"));
      }
    }
  }
  return [...files].sort();
}

export function sourceDigest(root: string, inputs = buildInputs(root)) {
  const hash = createHash("sha256");
  for (const name of inputs) {
    hash.update(name).update("\0").update(digest(fs.readFileSync(path.join(root, name))));
  }
  return hash.digest("hex");
}

export async function verifyClient(root: string, build: ProductBuild) {
  const directory = path.join(root, CLIENT_DIR);
  const scripts = await clientScripts(root, build.client["client.json"]);
  await readClientPage(directory, scripts);
  for (const file of ["client.json", ...PUBLIC_STATIC_FILES, ...scripts]) {
    if (digest(fs.readFileSync(path.join(directory, file))) !== build.client[file]) {
      throw new InvalidBuild("Mismatched client file " + file + ". " + BUILD_HELP);
    }
  }
}

export async function requireCurrentBuild(root = ROOT) {
  const build = await readBuild(root);
  if (build.source !== sourceDigest(root)) throw new InvalidBuild("Build is out of date. " + BUILD_HELP);
  await verifyServer(root, build);
  await verifyClient(root, build);
  return build.source;
}
