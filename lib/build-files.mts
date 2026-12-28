import { hash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isPlainRecord } from "./plain-record.mts";
import { BUILD_FILE, SERVER_DIR } from "./build-paths.mts";

export { BUILD_FILE, CLIENT_DIR, SERVER_DIR } from "./build-paths.mts";
export const SERVER_ENTRIES = ["server.mjs", "demo.mjs", "generate-stress-dictionary.mjs"];
export const SERVER_CHUNK = /^chunk-[\w-]{8}\.mjs$/;
export const BUILD_HELP = "Run npm ci and npm run build, then restart the server.";

export class InvalidBuild extends Error {}

export interface ProductBuild {
  source: string;
  bootstrap: string;
  server: Record<string, string>;
  serverImports: string[];
  client: Record<string, string>;
}

export function digest(content: string | Uint8Array) {
  return hash("sha256", content);
}

export function checkServerNames(names: string[], imports: string[]) {
  if (!SERVER_ENTRIES.every(name => names.includes(name))
    || !names.every(name => SERVER_ENTRIES.includes(name) || SERVER_CHUNK.test(name))) {
    throw new InvalidBuild("Unexpected Node build files. " + BUILD_HELP);
  }
  // All entries ship together, so the union of the bundler's static and
  // dynamic imports covers transitive chunks without parsing generated JS.
  for (const dependency of imports) {
    if (!names.includes(dependency)) throw new InvalidBuild("Missing Node dependency " + dependency + ". " + BUILD_HELP);
  }
  if (!names.every(name => SERVER_ENTRIES.includes(name) || imports.includes(name))) {
    throw new InvalidBuild("Unreferenced Node build files. " + BUILD_HELP);
  }
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function digests(value: unknown): value is Record<string, string> {
  return isPlainRecord(value) && Object.values(value).every(isDigest);
}

export function serverVersion(build: ProductBuild) {
  return build.bootstrap + build.server["server.mjs"];
}

// Only server entry and chunk names from this manifest may become paths.
// Public URLs are always selected separately by the static allowlist.
export async function readBuild(root: string): Promise<ProductBuild> {
  let manifest: unknown;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(root, BUILD_FILE), "utf8"));
  } catch (error) {
    throw new InvalidBuild("Missing or unreadable build. " + BUILD_HELP, { cause: error });
  }
  if (!isPlainRecord(manifest) || !isDigest(manifest.source) || !isDigest(manifest.bootstrap)
    || !Array.isArray(manifest.serverImports) || !manifest.serverImports.every(name => typeof name === "string")
    || !digests(manifest.server) || !digests(manifest.client) || !manifest.client["client.json"]) {
    throw new InvalidBuild("Invalid build manifest. " + BUILD_HELP);
  }
  const { source, bootstrap, server, serverImports, client } = manifest;
  checkServerNames(Object.keys(server), serverImports);
  return { source, bootstrap, server, serverImports, client };
}

export async function verifyServer(root: string, build: ProductBuild) {
  const verify = async (name: string, expected: string) => {
    const file = path.join(root, name);
    try {
      if ((await fs.lstat(file)).isFile() && digest(await fs.readFile(file)) === expected) return;
    } catch (error) {
      throw new InvalidBuild("Cannot read " + name + ". " + BUILD_HELP, { cause: error });
    }
    throw new InvalidBuild("Mismatched Node module " + name + ". " + BUILD_HELP);
  };
  await verify("server.js", build.bootstrap);
  for (const [name, expected] of Object.entries(build.server)) await verify(SERVER_DIR + "/" + name, expected);
}
