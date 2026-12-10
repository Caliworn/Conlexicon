#!/usr/bin/env node
// File shapes of the front end (docs/FRONTEND_MODULE_PLAN.md 3.6). index.html loads lib, then
// app/core, app/components and app/pages, then app.js; every app/ file is loaded and served.
// Loading a component declares only its namespace and loading a page declares nothing, so their
// private functions stay out of the global scope; a page registers exactly one descriptor.
// app.js runs inside one IIFE, so a file that refers to its names throws a ReferenceError when
// that code runs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { PUBLIC_STATIC_FILES } = require("../lib/static-server");

const ROOT_DIR = path.resolve(__dirname, "..");
const LAYERS = ["lib/", "app/core/", "app/components/", "app/pages/"];

const read = (file) => fs.readFileSync(path.join(ROOT_DIR, file), "utf8");
const html = read("index.html");
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((match) => match[1]);
const appIndex = scripts.indexOf("app.js");
assert.equal(appIndex, scripts.length - 1, "index.html loads app.js after every other script");

// The body of app.js is not indented, so the IIFE must open on the first code line, close on the
// last, and no line in between may close it early.
const appLines = read("app.js").trimEnd().split("\n");
const firstCodeLine = appLines.findIndex((line) => !line.startsWith("//"));
assert.equal(appLines[firstCodeLine], "(() => {", "app.js opens its IIFE on its first code line");
assert.equal(appLines[appLines.length - 1], "})();", "app.js closes its IIFE on its last line");
assert.equal(appLines.filter((line) => line === "})();").length, 1, "app.js closes its IIFE only once");

function layerOf(script) {
  const layer = LAYERS.findIndex((prefix) => script.startsWith(prefix));
  assert.ok(layer >= 0, `${script} belongs to one of the layers ${LAYERS.join(", ")}`);
  assert.ok(script.startsWith("lib/") || script.split("/").length === 3, `${script} sits directly in its layer folder`);
  return layer;
}

// Dependencies only point at earlier scripts, so the layers load in order.
const beforeApp = scripts.slice(0, appIndex);
beforeApp.reduce((previous, script) => {
  const layer = layerOf(script);
  assert.ok(layer >= previous, `${script} loads after a script of a later layer`);
  return layer;
}, 0);

function appFiles(dir) {
  return fs.readdirSync(path.join(ROOT_DIR, dir), { withFileTypes: true }).flatMap((item) => {
    const file = `${dir}/${item.name}`;
    return item.isDirectory() ? appFiles(file) : [file];
  });
}

const served = new Set(PUBLIC_STATIC_FILES);
for (const file of appFiles("app")) {
  assert.ok(file.endsWith(".js"), `${file}: app/ only holds scripts`);
  assert.ok(beforeApp.includes(file), `index.html loads ${file}`);
  assert.ok(served.has(file), `${file} is in the public static file list`);
}

const components = beforeApp.filter((script) => script.startsWith("app/components/"));
const pages = beforeApp.filter((script) => script.startsWith("app/pages/"));

// A component's namespace is named after its file: morphology-view.js declares MorphologyView.
function componentName(file) {
  return path.basename(file, ".js").replace(/(^|-)([a-z])/g, (_, __, letter) => letter.toUpperCase());
}

// Without a DOM, loading may only declare and register; touching the document or app.js throws.
function loadInPageOrder() {
  const context = vm.createContext({
    crypto: { getRandomValues: (array) => globalThis.crypto.getRandomValues(array) },
    structuredClone,
  });
  context.window = context;
  const registrations = [];
  for (const script of beforeApp) {
    if (script.startsWith("app/components/") || script.startsWith("app/pages/")) {
      const globals = new Set(Object.getOwnPropertyNames(context));
      const before = registrations.length;
      vm.runInContext(read(script), context, { filename: script });
      const added = Object.getOwnPropertyNames(context).filter((name) => !globals.has(name));
      assert.deepEqual(added, [], `${script} adds no global properties (top-level var or function)`);
      if (script.startsWith("app/pages/")) {
        assert.equal(registrations.length - before, 1, `${script} registers exactly one page`);
      } else {
        assert.equal(registrations.length, before, `${script} registers no page`);
        const name = componentName(script);
        assert.equal(vm.runInContext(`typeof ${name}`, context), "object", `${script} declares its namespace ${name}`);
      }
      continue;
    }
    vm.runInContext(read(script), context, { filename: script });
    if (script === "app/core/page-registry.js") {
      context.recordRegistration = (page) => registrations.push(page);
      vm.runInContext(`appPages.register = ((register) => (page) => {
        recordRegistration(page);
        register(page);
      })(appPages.register);`, context);
    }
  }
  return registrations;
}

const registered = loadInPageOrder();
assert.equal(registered.length, pages.length);
for (const page of registered) {
  assert.equal(typeof page.id, "string", "a page descriptor has an id");
  assert.equal(typeof page.render, "function", `page "${page.id}" has render()`);
}

// The VM does not show top-level let, const or class as global properties, but running the code
// a second time in the same context redeclares them and throws. Each run gets its own stub of
// appPages so the registrations do not collide.
function assertNoLexicalDeclarations(file, source) {
  const context = vm.createContext({ appPages: { register() {} } });
  context.window = context;
  for (const run of [1, 2]) {
    assert.doesNotThrow(
      () => vm.runInContext(source, context, { filename: `${file} (run ${run})` }),
      `${file} declares no top-level let, const or class`,
    );
  }
}

for (const file of pages) {
  assertNoLexicalDeclarations(file, read(file));
}
for (const file of components) {
  const name = componentName(file);
  const source = read(file);
  const declaration = new RegExp(`^const ${name} = (?=\\(\\(\\) => \\{$)`, "m");
  const matches = source.match(new RegExp(declaration.source, "gm")) || [];
  assert.equal(matches.length, 1, `${file} declares const ${name} = (() => { once, at the start of a line`);
  assertNoLexicalDeclarations(file, source.replace(declaration, ""));
}

console.log("App module checks passed.");
