#!/usr/bin/env node
import { required } from "./test-assertions.mts";
import type { PageDescriptor, View } from "../app/core/page-registry.ts";
// All app modules and their page factories must load without a DOM. Every
// navigation target has one factory and one Vue view. A new application owns
// distinct page sessions, with no mutable registry left over from an old one.
import ts from "typescript";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { CLIENT_DIR, PUBLIC_STATIC_FILES } from "../lib/static-server.mts";
import { ROOT as ROOT_DIR, requireCurrentBuild } from "./build-inputs.mts";

await requireCurrentBuild();
const read = (file: string) => fs.readFileSync(path.join(ROOT_DIR, file), "utf8");

function appFiles(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT_DIR, dir), { withFileTypes: true }).flatMap((item) => {
    const file = `${dir}/${item.name}`;
    return item.isDirectory() ? appFiles(file) : [file];
  });
}

// A component's namespace is named after its file: virtual-list.ts exports VirtualList.
function componentName(file: string) {
  return path.basename(file, path.extname(file)).replace(/(^|-)([a-z])/g, (_, __: string, letter: string) => letter.toUpperCase());
}

// A page's scripts in order, as "module <src>" or "classic <src>". An inline script has no src.
function pageScripts(page: string) {
  return [...read(page).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([, attributes, body]) => {
    const src = attributes.match(/\bsrc="([^"]+)"/)?.[1];
    assert.ok(src && !body.trim(), `${page}: scripts live in files; an inline script cannot be type-checked`);
    assert.doesNotMatch(attributes, /\b(?:async|defer)\b/, `${page}: preserve parser order`);
    return `${/\btype="module"/.test(attributes) ? "module" : "classic"} ${src}`;
  });
}
const served = new Set(PUBLIC_STATIC_FILES);
const FIRST_PAINT = ["classic lib/layered-acrylic.js", "classic boot.js"];
const PAGE_SCRIPTS = {
  "index.html": [...FIRST_PAINT, "classic lib/vendor/markdown-it.min.js", "module client/main.js"],
  "liquid-glass-lab.html": ["module liquid-glass-lab.js"],
  "control-gallery.html": ["module control-gallery.js"],
  "layered-acrylic-lab.html": ["classic lib/layered-acrylic.js", "module layered-acrylic-lab.js"],
};
for (const [page, expected] of Object.entries(PAGE_SCRIPTS)) {
  const scripts = pageScripts(path.join(CLIENT_DIR, page))
    .map(script => script.replace(/^module client\/main-[\w-]{8}\.js$/, "module client/main.js"));
  assert.deepEqual(scripts, expected, `${page} loads its scripts in this order and format`);
  for (const script of scripts) {
    const file = script.split(" ")[1];
    if (file === "client/main.js") continue;
    assert.ok(served.has(file), `${page}: ${file} is in the public static file list`);
  }
}
// The first-paint scripts run before the shell's markup, so the theme, skin and acrylic filters
// apply to the first frame.
const html = read(path.join(CLIENT_DIR, "index.html"));
assert.ok(html.indexOf('src="boot.js"') < html.indexOf('id="conlexicon"'), "boot.js runs before the app shell's markup");
const classicScripts = PAGE_SCRIPTS["index.html"].filter((script) => script.startsWith("classic lib/")).map((script) => script.split(" ")[1]);

// app/package.json marks app/ as modules for Node; the browser takes the type from the script tag.
assert(!served.has("workbench.ts"), "the shell is only served from the Vite build");
const files = appFiles("app").filter((file) => file !== "app/package.json");
assert.deepEqual(JSON.parse(read("app/package.json")), { type: "module" }, "app/package.json only sets the module type");
for (const file of files) {
  assert.ok(file.endsWith(".ts"), file + ": app/ only holds TypeScript modules");
  assert.match(file, /^app\/(?:core|workspace|components|pages)\/[^/]+$/, `${file} sits directly in its application layer`);
  assert(!served.has(file), `${file} must stay private to the build`);
}
const components = files.filter((file) => file.startsWith("app/components/"));
const pages = files.filter((file) => file.startsWith("app/pages/"));

// Check the composition root using syntax, independent of wrapping and whitespace.
function checkPageList(source: string, expected: string[]) {
  const file = ts.createSourceFile("workbench.ts", source, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, string>(), instances = new Map<string, string>();
  const lists: string[][] = [];
  for (const item of file.statements) {
    if (ts.isImportDeclaration(item) && item.importClause?.name && ts.isStringLiteral(item.moduleSpecifier)) {
      imports.set(item.importClause.name.text, item.moduleSpecifier.text.replace(/^\.\//, ""));
    }
  }
  const factory = file.statements.find((node): node is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === "createWorkbench");
  assert.ok(factory?.body);
  for (const item of factory.body.statements.filter(ts.isVariableStatement)) {
    for (const declaration of item.declarationList.declarations) {
      const call = declaration.initializer;
      if (!call || !ts.isCallExpression(call)) continue;
      const name = call.expression.getText(file);
      if (name === "createPageRegistry") {
        assert.ok(ts.isArrayLiteralExpression(call.arguments[0]));
        lists.push(call.arguments[0].elements.map(node => node.getText(file)));
      } else if (imports.get(name)?.startsWith("app/pages/")) {
        instances.set(declaration.name.getText(file), required(imports.get(name)));
      }
    }
  }
  assert.equal(lists.length, 1, "one registry per application");
  assert.deepEqual([...instances.values()].sort(), [...expected].sort(), "instantiate every page once per application");
  assert.deepEqual(lists[0].map(name => instances.get(name)).sort(), [...expected].sort(), "register each instance once");
}
const app = read("workbench.ts");
checkPageList(app, pages);
assert.throws(() => checkPageList(app.replace("  tagsPage,", "  editorPage,"), pages), /register each instance once/);
assert.throws(() => checkPageList(app.replace("const tagsPage = createTagsPage();", ""), pages), /instantiate every page/);

// The globals the lib/ classic scripts leave, as the browser has them before workbench.ts runs. There
// is no document, so a module that touches the DOM while loading throws.
async function loadModules() {
  Object.assign(globalThis, { window: globalThis });
  for (const script of classicScripts) {
    vm.runInThisContext(read(path.join(CLIENT_DIR, script)), { filename: script });
  }
  const globals = new Set(Object.getOwnPropertyNames(globalThis));
  const loaded = new Map<string, Record<string, unknown>>();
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
    const component = required(loaded.get(file));
    assert.deepEqual(Object.keys(component), [name], `${file} exports only its namespace ${name}`);
    assert.equal(typeof component[name], "object", `${file} exports the object ${name}`);
  }
  const ids = new Set<View>(), descriptors: PageDescriptor[] = [];
  for (const file of pages) {
    const exported = required(loaded.get(file));
    assert.deepEqual(Object.keys(exported), ["default"], `${file} exports only its page factory`);
    assert.equal(typeof exported.default, "function");
    const createPage = exported.default as () => PageDescriptor;
    const page = createPage();
    const next = createPage();
    assert.notEqual(page, next, file);
    if (page.commands) assert.notEqual(page.commands, next.commands, file);
    assert.notEqual(page.render, next.render, file);
    descriptors.push(page);
    assert.equal(typeof page.id, "string", `${file}: the descriptor has an id`);
    assert.equal(typeof page.render, "function", `page "${page.id}" has render()`);
    assert.ok(!ids.has(page.id), `page id "${page.id}" is used once`);
    ids.add(page.id);
  }
  const { labels, createPageRegistry } = await import("../app/core/page-registry.ts");
  assert.deepEqual([...ids].sort(), Object.keys(labels).sort());
  assert.throws(() => createPageRegistry([...descriptors, descriptors[0]]), /already registered/);
  assert.throws(() => createPageRegistry(descriptors.slice(1)), /Missing page/);
  const released: View[] = [];
  const registry = createPageRegistry(descriptors.map(page => ({ ...page, dispose: () => released.push(page.id) })));
  assert.equal(registry.get("editor").id, "editor");
  registry.dispose();
  assert.deepEqual(released, [...ids]);
  assert.throws(() => registry.get("editor"), /Unknown page/);
  console.log("App module checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
