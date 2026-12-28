#!/usr/bin/env node
// Use the real watcher and compiler under .tmp so the fixture can resolve
// the project's Vite installation without touching any checkout inputs.
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { CLIENT_DIR } from "../lib/build-paths.mts";
import { ROOT, buildInputs } from "./build-inputs.mts";
import { watchBuilds } from "./dev.mts";

async function check(root: string) {
  for (const name of buildInputs(ROOT)) {
    const file = path.join(root, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.copyFile(path.join(ROOT, name), file);
  }
  process.env.CONLEXICON_DATA_DIR = path.join(root, "temporary");
  const controller = new AbortController();
  let event = Promise.withResolvers<boolean>();
  async function changed(edit: () => Promise<void>) {
    event = Promise.withResolvers<boolean>();
    const timeout = setTimeout(() => event.reject(new Error("No rebuild after input change")), 30000);
    try {
      await edit();
      return await event.promise;
    } finally {
      clearTimeout(timeout);
    }
  }

  try {
    const first = watchBuilds(root, restart => event.resolve(restart), error => event.reject(error), controller.signal);
    await Promise.all([first, event.promise]);
    const name = "watch-new.css";
    const source = path.join(root, name);
    const output = path.join(root, CLIENT_DIR, name);
    const list = path.join(root, "lib/static-server.mts");
    const previous = await fs.readFile(list, "utf8");
    const updated = previous.replace('"styles.css",', `"styles.css", "${name}",`);
    assert.notEqual(updated, previous);
    await fs.writeFile(source, "/* first */");
    assert.equal(await changed(() => fs.writeFile(list, updated)), true, "new static route requires a restart");
    assert.equal(await fs.readFile(output, "utf8"), "/* first */");
    assert.equal(await changed(() => fs.writeFile(source, "/* second */")), false, "CSS alone needs a refresh");
    assert.equal(await fs.readFile(output, "utf8"), "/* second */");
  } finally {
    controller.abort();
  }
}

const parent = path.join(ROOT, ".tmp");
await fs.mkdir(parent, { recursive: true });
const root = await fs.mkdtemp(path.join(parent, "watch-"));
try {
  await check(root);
  console.log("Development watcher picked up a newly registered root asset.");
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
