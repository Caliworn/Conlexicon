#!/usr/bin/env node
// File shapes of the front end (docs/APP_SHELL_SPEC.md 5.7). Before the first paint index.html runs
// two classic scripts, lib/layered-acrylic.ts and boot.ts; it then loads the vendored libraries and
// workbench.js, the one module, which imports everything under app/. The helper pages load their own
// module, named after the page, and the Layered Acrylic Lab the acrylic script before it; no page
// has an inline script. Loading a module only declares: without a DOM every app/ module loads, a
// component exports the namespace named after its file and a page exports its descriptor. workbench.js
// registers the pages from one list, which holds every file in app/pages/. Names, imports and their
// direction, and that classic scripts neither import nor export, are checked by npm run check:types
// (scripts/check-types.mjs).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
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

// A page's scripts in order, as "module <src>" or "classic <src>". An inline script has no src.
function pageScripts(page) {
  return [...read(page).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([, attributes, body]) => {
    const src = attributes.match(/\bsrc="([^"]+)"/)?.[1];
    assert.ok(src && !body.trim(), `${page}: scripts live in files; an inline script cannot be type-checked`);
    return `${/\btype="module"/.test(attributes) ? "module" : "classic"} ${src}`;
  });
}
const served = new Set(PUBLIC_STATIC_FILES);
const FIRST_PAINT = ["classic lib/layered-acrylic.ts", "classic boot.ts"];
const PAGE_SCRIPTS = {
  "index.html": [...FIRST_PAINT, "classic lib/vendor/markdown-it.min.js", "module ui/main.ts"],
  "liquid-glass-lab.html": ["module liquid-glass-lab.ts"],
  "control-gallery.html": ["module control-gallery.ts"],
  "layered-acrylic-lab.html": ["classic lib/layered-acrylic.ts", "module layered-acrylic-lab.ts"],
};
for (const [page, expected] of Object.entries(PAGE_SCRIPTS)) {
  const scripts = pageScripts(page);
  assert.deepEqual(scripts, expected, `${page} loads its scripts in this order and format`);
  for (const script of scripts) {
    const file = script.split(" ")[1];
    if (file === "ui/main.ts") continue;
    assert.ok(served.has(file), `${page}: ${file} is in the public static file list`);
  }
}
// The first-paint scripts run before the shell's markup, so the theme, skin and acrylic filters
// apply to the first frame.
const html = read("index.html");
assert.ok(html.indexOf('src="boot.ts"') < html.indexOf('id="conlexicon"'), "boot.ts runs before the app shell's markup");
const classicScripts = PAGE_SCRIPTS["index.html"].filter((script) => script.startsWith("classic lib/")).map((script) => script.split(" ")[1]);

// app/package.json marks app/ as modules for Node; the browser takes the type from the script tag.
assert(!served.has("workbench.js"), "the shell is only served from the Vite build");
const files = appFiles("app").filter((file) => file !== "app/package.json");
assert.deepEqual(JSON.parse(read("app/package.json")), { type: "module" }, "app/package.json only sets the module type");
for (const file of files) {
  assert.ok(/\.(?:js|ts)$/.test(file), `${file}: app/ only holds modules, in JavaScript or TypeScript`);
  assert.match(file, /^app\/(?:core|workspace|components|pages)\/[^/]+$/, `${file} sits directly in its application layer`);
  assert(!served.has(file), `${file} must stay private to the build`);
}
const components = files.filter((file) => file.startsWith("app/components/"));
const pages = files.filter((file) => file.startsWith("app/pages/"));

// The page list in workbench.js: every name in it is a default import from app/pages/, and together
// they are the files in that folder.
const app = read("workbench.js");
const pageImports = new Map([...app.matchAll(/^import (\w+) from "\.\/(app\/pages\/[^"]+)";$/gm)].map((match) => [match[1], match[2]]));
const list = app.match(/^const PAGES = \[\n((?:  \w+,\n)+)\];\nPAGES\.forEach\(\(page\) => appPages\.register\(page\)\);$/m);
assert.ok(list, "workbench.js lists the pages in const PAGES = [ … ] and registers each of them");
const listed = list[1].trim().split(/,\s*/).filter(Boolean);
for (const name of listed) {
  assert.ok(pageImports.has(name), `${name} in the page list is a default import from app/pages/`);
}
assert.deepEqual(listed.map((name) => pageImports.get(name)).sort(), [...pages].sort(), "the page list in workbench.js holds every file in app/pages/");

// The globals the lib/ classic scripts leave, as the browser has them before workbench.js runs. There
// is no document, so a module that touches the DOM while loading throws.
async function loadModules() {
  globalThis.window = globalThis;
  for (const script of classicScripts) {
    const source = read(script);
    vm.runInThisContext(script.endsWith(".ts") ? stripTypeScriptTypes(source, { mode: "strip" }) : source, { filename: script });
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
