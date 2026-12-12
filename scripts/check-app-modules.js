#!/usr/bin/env node
// File shapes of the front end (docs/APP_SHELL_SPEC.md 5.7). index.html loads lib/ as classic
// scripts and then app.js, the one module, which imports everything under app/. Loading a module
// only declares: without a DOM every app/ module loads, a component exports the namespace named
// after its file and a page exports its descriptor. app.js registers the pages from one list,
// which holds every file in app/pages/. Names, imports and their direction are checked by
// npm run check:types (scripts/check-types.mjs).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const { PUBLIC_STATIC_FILES } = require("../lib/static-server");

const ROOT_DIR = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT_DIR, file), "utf8");

function appFiles(dir) {
  return fs.readdirSync(path.join(ROOT_DIR, dir), { withFileTypes: true }).flatMap((item) => {
    const file = `${dir}/${item.name}`;
    return item.isDirectory() ? appFiles(file) : [file];
  });
}

// A component's namespace is named after its file: morphology-view.js exports MorphologyView.
function componentName(file) {
  return path.basename(file, path.extname(file)).replace(/(^|-)([a-z])/g, (_, __, letter) => letter.toUpperCase());
}

const html = read("index.html");
const scriptTags = [...html.matchAll(/<script\b([^>]*)>/g)].map((match) => match[1]);
const sources = scriptTags.map((attributes) => attributes.match(/\bsrc="([^"]+)"/)?.[1]);
const modules = scriptTags.filter((attributes) => /\btype="module"/.test(attributes));
assert.deepEqual(modules, [' type="module" src="app.js"'], "index.html loads app.js as its only module");
assert.equal(sources.at(-1), "app.js", "app.js is the last script");
const classicScripts = sources.slice(0, -1).filter(Boolean);
for (const script of classicScripts) {
  assert.ok(script.startsWith("lib/"), `${script}: only lib/ is loaded as classic scripts; app.js imports app/`);
}

// app/package.json marks app/ as modules for Node; the browser takes the type from the script tag.
const served = new Set(PUBLIC_STATIC_FILES);
assert.ok(served.has("app.js"), "app.js is in the public static file list");
const files = appFiles("app").filter((file) => file !== "app/package.json");
assert.deepEqual(JSON.parse(read("app/package.json")), { type: "module" }, "app/package.json only sets the module type");
for (const file of files) {
  assert.ok(/\.(?:js|ts)$/.test(file), `${file}: app/ only holds modules, in JavaScript or TypeScript`);
  assert.equal(file.split("/").length, 3, `${file} sits directly in app/core, app/components or app/pages`);
  assert.ok(served.has(file), `${file} is in the public static file list`);
}
const components = files.filter((file) => file.startsWith("app/components/"));
const pages = files.filter((file) => file.startsWith("app/pages/"));

// The page list in app.js: every name in it is a default import from app/pages/, and together
// they are the files in that folder.
const app = read("app.js");
const pageImports = new Map([...app.matchAll(/^import (\w+) from "\.\/(app\/pages\/[^"]+)";$/gm)].map((match) => [match[1], match[2]]));
const list = app.match(/^const PAGES = \[\n((?:  \w+,\n)+)\];\nPAGES\.forEach\(\(page\) => appPages\.register\(page\)\);$/m);
assert.ok(list, "app.js lists the pages in const PAGES = [ … ] and registers each of them");
const listed = list[1].trim().split(/,\s*/).filter(Boolean);
for (const name of listed) {
  assert.ok(pageImports.has(name), `${name} in the page list is a default import from app/pages/`);
}
assert.deepEqual(listed.map((name) => pageImports.get(name)).sort(), [...pages].sort(), "the page list in app.js holds every file in app/pages/");

// The lib/ models the modules read from window, as the browser has them before app.js runs. There
// is no document, so a module that touches the DOM while loading throws.
async function loadModules() {
  globalThis.window = globalThis;
  for (const script of classicScripts) {
    vm.runInThisContext(read(script), { filename: script });
  }
  const globals = new Set(Object.getOwnPropertyNames(globalThis));
  const loaded = new Map();
  for (const file of files) {
    loaded.set(file, await import(pathToFileURL(path.join(ROOT_DIR, file)).href));
  }
  const added = Object.getOwnPropertyNames(globalThis).filter((name) => !globals.has(name));
  assert.deepEqual(added, [], "loading the app/ modules adds no global properties");
  return loaded;
}

async function main() {
  const loaded = await loadModules();
  for (const file of components) {
    const name = componentName(file);
    assert.deepEqual(Object.keys(loaded.get(file)), [name], `${file} exports only its namespace ${name}`);
    assert.equal(typeof loaded.get(file)[name], "object", `${file} exports the object ${name}`);
  }
  const ids = new Set();
  for (const file of pages) {
    const exported = loaded.get(file);
    assert.deepEqual(Object.keys(exported), ["default"], `${file} exports only its page descriptor`);
    const page = exported.default;
    assert.equal(typeof page.id, "string", `${file}: the descriptor has an id`);
    assert.equal(typeof page.render, "function", `page "${page.id}" has render()`);
    assert.ok(!ids.has(page.id), `page id "${page.id}" is used once`);
    ids.add(page.id);
  }
  console.log("App module checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
