#!/usr/bin/env node
// Assemble a local runtime from the production asset list and the Node
// entry's actual imports. No recursive project copy, data or node_modules.
const fs = require("node:fs/promises");
const path = require("node:path");
const { createRequire, isBuiltin } = require("node:module");
const ts = require("typescript");
const { CLIENT_DIR, PUBLIC_STATIC_FILES, clientScripts } = require("../../lib/static-server.mts");

const root = path.resolve(__dirname, "../..");

async function serverFiles() {
  const sources = new Set([
    "server.js", "scripts/demo.js", "e2e/support/server.js", "scripts/generate-stress-dictionary.js",
    "scripts/data-directories.mts",
  ]);
  for (const name of sources) {
    const file = path.join(root, name);
    const resolve = createRequire(file).resolve;
    const source = await fs.readFile(file, "utf8");
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (isBuiltin(fileName)) continue;
      if (!fileName.startsWith(".")) throw new Error("Non-local runtime dependency " + fileName);
      const relative = path.relative(root, resolve(fileName)).split(path.sep).join("/");
      if (!sources.has(relative) && !/^lib\/[\w-]+\.(?:js|mts)$/.test(relative)) {
        throw new Error("Unexpected runtime import " + relative);
      }
      sources.add(relative);
    }
  }
  return sources;
}

async function prepareRuntime(parent) {
  const files = await serverFiles();
  const scripts = await clientScripts(root);
  for (const asset of PUBLIC_STATIC_FILES) if (asset !== "index.html") files.add(asset);
  for (const asset of ["index.html", "client.json", ...scripts]) files.add(CLIENT_DIR + "/" + asset);
  for (const family of ["charis", "noto-sans", "noto-sans-mono"]) files.add("assets/fonts/" + family + "/OFL.txt");
  files.add("lib/vendor/markdown-it.LICENSE");
  files.add("THIRD_PARTY_NOTICES.md");

  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, "conlexicon-vue-"));
  try {
    for (const name of files) {
      const from = path.join(root, name);
      const to = path.join(directory, name);
      if (!(await fs.lstat(from)).isFile()) throw new Error("Expected a regular file " + name);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    }
    const { name, description, scripts: { demo, start } } = require("../../package.json");
    await fs.writeFile(path.join(directory, "package.json"),
      JSON.stringify({ name, description, private: true, scripts: { demo, start } }, null, 2) + "\n");
    await fs.copyFile(path.join(root, "docs/VUE3_OFFLINE.md"), path.join(directory, "README.md"));
    return directory;
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (require.main === module) {
  prepareRuntime(path.join(root, ".tmp")).then(directory => {
    console.log("Prepared local Conlexicon runtime");
    console.log(directory);
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
module.exports = { prepareRuntime };
