// Exercise stale and partial products without changing the real build, its
// timestamps or any working tree inputs. No compiler or Vite needed here.
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { BUILD_FILE, SERVER_DIR, readBuild } from "../lib/build-files.mts";
import { CLIENT_DIR, PUBLIC_STATIC_FILES, clientScripts } from "../lib/static-server.mts";
import { ROOT, buildInputs, requireCurrentBuild } from "./build-inputs.mts";

async function check(root: string) {
  const build = await readBuild(ROOT);
  const current = () => requireCurrentBuild(root);
  await assert.rejects(current(), /npm run build/);
  const client = ["client.json", ...PUBLIC_STATIC_FILES, ...await clientScripts(ROOT)];
  for (const name of [
    ...buildInputs(ROOT), BUILD_FILE,
    ...client.map(file => CLIENT_DIR + "/" + file),
    ...Object.keys(build.server).map(file => SERVER_DIR + "/" + file),
  ]) {
    const target = path.join(root, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(ROOT, name), target);
  }
  assert.equal(await current(), build.source);
  for (const name of ["lib/entry-search-model.mts", "lib/server.mts", "scripts/demo.mts", "scripts/test-server.mts",
    "scripts/generate-stress-dictionary.mts", "ui/App.vue", "boot.ts", "styles.css", "vite.config.mts"]) {
    const file = path.join(root, name);
    const original = await fs.readFile(file);
    const stat = await fs.stat(file);
    const edited = Buffer.from(original);
    edited[0] ^= 1;
    await fs.writeFile(file, edited);
    await fs.utimes(file, stat.atime, stat.mtime);
    await assert.rejects(current(), /out of date/, name);
    await fs.writeFile(file, original);
  }
  for (const [name, reason] of [
    [SERVER_DIR + "/server.mjs", /Mismatched Node module/],
    [SERVER_DIR + "/generate-stress-dictionary.mjs", /Mismatched Node module/],
    [CLIENT_DIR + "/boot.js", /Mismatched client file/],
    [CLIENT_DIR + "/client.json", /Mismatched client manifest/],
  ] as const) {
    const file = path.join(root, name);
    await fs.appendFile(file, " ");
    await assert.rejects(current(), reason);
    await fs.copyFile(path.join(ROOT, name), file);
  }
  const marker = path.join(root, BUILD_FILE);
  await fs.writeFile(marker, JSON.stringify({ ...build, server: { ...build.server, "../server.js": build.bootstrap } }));
  await assert.rejects(current(), /Unexpected Node build files/);
  await fs.writeFile(marker, "{");
  await assert.rejects(current(), /npm run build/);
  await fs.unlink(marker);
  await assert.rejects(current(), /npm run build/);
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), "conlexicon-build-"));
try {
  await check(root);
  console.log("Build input, manifest, Node and browser integrity checks passed.");
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
