#!/usr/bin/env node
// Types, names and imports of the front-end and server modules (docs/APP_SHELL_SPEC.md 5.7), checked
// with the TypeScript compiler (a dev dependency; npm run check:types). There is one program for
// each environment, its options and files from tsconfig.browser.json, tsconfig.worker.json or
// tsconfig.server.json, with checkJs turned on: without it the compiler reports nothing for a
// JavaScript file. A lib/ module's layer follows from the configs that list it
// (docs/TYPESCRIPT_PLAN.md 2.10): shared (browser and server), browser only, geometry (browser and
// worker), worker only; one no config but the server's lists is a server module. The pages' script
// tags name the rest: their classic scripts, and the helper pages' module entries. It fails on:
//   - any diagnostic in a TypeScript file (.ts, .mts, .d.ts), all of them strict;
//   - in a JavaScript file, a name that is not declared or imported, also in a shorthand property
//     ({ name }); an import of a module or an exported name that does not exist; an imported name
//     that is never used. Other type errors in JavaScript are ignored;
//   - a syntax error, a compiler option error or a file that cannot be read;
//   - an import or re-export whose path, joined to its file's folder, is not exactly a file on disk,
//     extension and case included: the browser loads that path as written. Only the server may
//     import node: built-ins; CommonJS require() is left to Node's rules;
//   - an import against the layers, type-only imports included: core imports core; the workspace
//     uses core, shared models and itself; pages and components can refer to workspace types but
//     get its operations from the shell. Only the application provider imports workbench.ts.
//     Front-end layers and helpers may import the shared, browser and geometry modules. Shared
//     modules import only each other; browser modules import shared, browser and geometry ones;
//     geometry imports only geometry; the worker imports geometry; server.js and the server
//     modules import each other and the shared modules;
//   - an unlisted source or a page or worker entry missing from its own project;
//   - a classic script that imports, exports or cannot be parsed as a script after stripping;
//   - a geometry or worker module that the server config lists;
//   - an initialization cycle among static imports and re-exports that survive stripping.
// Names that lib/ classic scripts leave on the global object are declared in
// scripts/browser-globals.d.ts. Before the real files, the check runs on a set of counter-examples
// kept in this file and fails unless it reports each one.
import fs from "node:fs";
import path from "node:path";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { Script } from "node:vm";
import { fileURLToPath } from "node:url";

const ts = createRequire(import.meta.url)("typescript");
const { parse: parseSfc } = createRequire(import.meta.url)("vue/compiler-sfc");
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BROWSER_CONFIG = "tsconfig.browser.json";
const VUE_CONFIG = "tsconfig.vue.json";
const WORKER_CONFIG = "tsconfig.worker.json";
const SERVER_CONFIG = "tsconfig.server.json";
const PAGES = ["index.html", "liquid-glass-lab.html", "control-gallery.html", "layered-acrylic-lab.html"];

// Diagnostic codes that are failures in a JavaScript file.
const MISSING_NAME = new Set([
  2304, // Cannot find name 'x'.
  2552, // Cannot find name 'x'. Did you mean 'y'?
  2582, 2583, 2584, // Cannot find name 'x'. Do you need … ?
  18004, // No value exists in scope for the shorthand property 'x'.
]);
const MISSING_IMPORT = new Set([
  2305, // Module 'm' has no exported member 'x'.
  2724, // 'm' has no exported member named 'x'. Did you mean 'y'?
  2614, // Module 'm' has no exported member 'x'. Did you mean to use 'import x from "m"' instead?
  1192, // Module 'm' has no default export.
  2613, // Module 'm' has no default export. Did you mean to use 'import { x } from "m"' instead?
  2306, // File 'm' is not a module.
  2307, // Cannot find module 'm' or its corresponding type declarations.
]);
// Unused names are failures in JavaScript only inside an import declaration.
const UNUSED = new Set([
  6133, // 'x' is declared but its value is never read.
  6192, // All imports in import declaration are unused.
]);

const isTypeScript = (file) => /\.(?:[cm]?ts|tsx)$/.test(file);

// The declaration files of the compiler and of Node, parsed once for all the programs: each case is
// a program of its own, and lib.dom.d.ts alone takes a large part of a second to parse.
const librarySources = new Map();

const FRONT_END_LIB = ["shared", "browser", "geometry"];
const ALLOWED = {
  core: new Set(["core", ...FRONT_END_LIB]),
  workspace: new Set(["workspace", "core", "shared"]),
  component: new Set(["core", "component", ...FRONT_END_LIB]),
  page: new Set(["core", "component", ...FRONT_END_LIB]),
  shell: new Set(["core", "workspace", "component", "page", ...FRONT_END_LIB]),
  ui: new Set(["ui", "sfc", "core", "component", "workspace", ...FRONT_END_LIB]),
  sfc: new Set(["ui", "sfc", "core", "component", ...FRONT_END_LIB]),
  browserTest: new Set(["core", "workspace", "component", "page", ...FRONT_END_LIB]),
  helper: new Set(FRONT_END_LIB),
  shared: new Set(["shared"]),
  browser: new Set(FRONT_END_LIB),
  geometry: new Set(["geometry"]),
  worker: new Set(["geometry"]),
  classic: new Set(),
  server: new Set(["server", "shared"]),
  serverTest: new Set(["server", "shared"]),
};
// The layers a set of files names; the other lib/ modules are the server's.
const LISTED_LAYERS = ["classic", "helper", "shared", "browser", "geometry", "worker"];

// Include setup scripts and composables in the same graph as the shell,
// checking syntax and all import targets. vue-tsc checks the actual SFC
// project, including template expressions, events, slots and directives.
function viewProject() {
  const name = path.join(ROOT_DIR, VUE_CONFIG);
  const config = ts.readConfigFile(name, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, " "));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT_DIR, undefined, name, undefined,
    [{ extension: ".vue", isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }]);
  if (parsed.errors.length) throw new Error(ts.flattenDiagnosticMessageText(parsed.errors[0].messageText, " "));
  const files = parsed.fileNames.map(file => path.relative(ROOT_DIR, file).split(path.sep).join("/")).filter(file => file.startsWith("ui/"));
  const templates = config.config.vueCompilerOptions;
  if (!parsed.options.strict || !parsed.options.noEmit || !templates?.strictTemplates
    || ["checkUnknownProps", "checkUnknownEvents", "checkUnknownDirectives", "checkUnknownComponents", "strictVModel"]
      .some(option => templates[option] === false)) {
    throw new Error("Vue scripts and templates must use strict checks");
  }
  return files;
}

function checkSuppression(file, source, problems) {
  if (/@(?:ts|vue)-(?:ignore|nocheck|skip|expect-error)\b/.test(source)) problems.push(`${file}: unexpected type suppression`);
}

function readView(file, source, problems) {
  checkSuppression(file, source, problems);
  if (!file.endsWith(".vue")) return source;
  const { descriptor, errors } = parseSfc(source, { filename: file });
  if (errors.length) problems.push(...errors.map(reason => `${file}: ${reason}`));
  if (descriptor.script || descriptor.scriptSetup?.lang !== "ts" || descriptor.scriptSetup?.src
    || !descriptor.template || descriptor.template.src || descriptor.customBlocks.length) {
    problems.push(`${file}: use a local TypeScript setup script and template`);
  }
  if (/\bv-html\b/.test(descriptor.template?.content ?? "")) problems.push(`${file}: unsafe template HTML`);
  return descriptor.scriptSetup?.content ?? "";
}

// Discover roots independently. A missing file in the project cannot be
// masked by an import resolving to it or by excluding it everywhere.
function sourceFiles() {
  const dirs = ["app", "lib", "scripts", "e2e", "ui"];
  const files = ts.sys.readDirectory(ROOT_DIR, [".ts", ".mts", ".cts", ".tsx", ".vue"],
    ["lib/vendor", "**/node_modules", "**/.tmp", "**/test-results"],
    ["*", ...dirs.map((dir) => `${dir}/**/*`)]);
  for (const dir of ["app", "ui"]) {
    files.push(...ts.sys.readDirectory(path.join(ROOT_DIR, dir), [".js", ".jsx", ".mjs", ".cjs"]));
  }
  return files.map((file) => path.relative(ROOT_DIR, file).split(path.sep).join("/"));
}

function checkCoverage(sources, browser, worker, server, pageScripts, ui = []) {
  const problems = [];
  const browserFiles = new Set([...browser.files, ...ui]);
  const serverFiles = new Set(server.files);
  const listed = new Set([...browserFiles, ...worker.files, ...server.files]);
  const frontEnd = new Set(pageScripts);
  for (const file of sources) {
    if (!listed.has(file)) problems.push(`${file}: not listed or included in any TypeScript project`);
    if (file.startsWith("app/") && !file.endsWith(".ts")) problems.push(`${file}: app modules must use TypeScript`);
    if (file.startsWith("ui/") && (!ui.includes(file) || !/\.(?:ts|vue)$/.test(file))) problems.push(`${file}: missing TypeScript or SFC root in ${VUE_CONFIG}`);
    if (file.startsWith("ui/") || file.startsWith("app/") || file.startsWith("scripts/type-tests/browser/") || file === "scripts/browser-globals.d.ts") frontEnd.add(file);
    if (file.startsWith("scripts/type-tests/server/") && !serverFiles.has(file)) problems.push(`${file}: missing from ${SERVER_CONFIG}`);
  }
  for (const file of frontEnd) {
    if (!browserFiles.has(file)) problems.push(`${file}: missing from ${BROWSER_CONFIG}`);
    if (serverFiles.has(file)) problems.push(`${file}: ${SERVER_CONFIG} must exclude the browser script`);
  }
  for (const file of worker.files) {
    if (serverFiles.has(file)) problems.push(`${file}: ${SERVER_CONFIG} must exclude it; it runs in the browser and the worker only`);
  }
  return problems;
}

// A config's options and the files it lists or includes, relative to root.
function readConfig(config) {
  const parsed = ts.getParsedCommandLineOfConfigFile(path.join(ROOT_DIR, config), { checkJs: true }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
    },
  });
  if (parsed.errors.length) {
    throw new Error(parsed.errors.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")).join("\n"));
  }
  const relative = (fileName) => path.relative(ROOT_DIR, fileName).split(path.sep).join("/");
  return { options: parsed.options, files: parsed.fileNames.map(relative) };
}

// The layers of the lib/ modules, from the configs that list them, and of the pages' scripts, from
// their script tags: own scripts without type="module" are classic, the module entries other than
// workbench.ts are the helper pages'.
function readLayers(browser, worker, server) {
  const lib = (files) => new Set(files.filter((file) => /^lib\/[^/]+\.m?ts$/.test(file)));
  const browserLib = lib(browser.files);
  const workerLib = lib(worker.files);
  const serverFiles = new Set(server.files);
  const scripts = PAGES.flatMap((page) => [...fs.readFileSync(path.join(ROOT_DIR, page), "utf8").matchAll(/<script\b([^>]*)>/g)]
    .map((match) => ({ src: match[1].match(/\bsrc="([^"]+)"/)?.[1], module: /\btype="module"/.test(match[1]) })))
    .filter(({ src }) => src && !src.startsWith("lib/vendor/"));
  const classic = new Set(scripts.filter((script) => !script.module).map(({ src }) => src));
  const layers = {
    classic,
    helper: new Set(scripts.filter((script) => script.module && script.src !== "ui/main.ts").map(({ src }) => src)),
    shared: new Set([...browserLib].filter((file) => serverFiles.has(file))),
    geometry: new Set([...browserLib].filter((file) => workerLib.has(file))),
    worker: new Set([...workerLib].filter((file) => !browserLib.has(file))),
  };
  layers.browser = new Set([...browserLib].filter((file) => !layers.shared.has(file) && !layers.geometry.has(file) && !classic.has(file)));
  return layers;
}

// files: paths relative to root. readFile(relative) returns the text or undefined, exists(relative)
// whether a file has exactly that path. layers: for each name in LISTED_LAYERS, the set of its
// files.
export function checkTypes({ root, files, readFile, exists, layers, options, ui = [] }) {
  const problems = [];
  const relative = (fileName) => path.relative(root, fileName).split(path.sep).join("/");
  const absolute = (file) => path.join(root, file);
  const host = ts.createCompilerHost(options);
  const ownFiles = new Set(files.map((file) => path.normalize(absolute(file))));
  const isOwn = (fileName) => ownFiles.has(path.normalize(fileName));
  const read = host.readFile;
  host.readFile = (fileName) => (isOwn(fileName) ? readFile(relative(fileName)) : read(fileName));
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    if (isOwn(fileName) || !/\/node_modules\/(?:typescript\/lib|@types\/node|undici-types)\//.test(fileName)) return getSourceFile(fileName, languageVersion, ...rest);
    if (!librarySources.has(fileName)) librarySources.set(fileName, getSourceFile(fileName, languageVersion, ...rest));
    return librarySources.get(fileName);
  };
  host.fileExists = ((fileExists) => (fileName) => (isOwn(fileName) ? readFile(relative(fileName)) !== undefined : fileExists(fileName)))(host.fileExists);
  // Module resolution asks whether a folder exists before it looks for a file in it.
  const ownDirs = new Set([...ownFiles].flatMap((fileName) => {
    const dirs = [];
    for (let dir = path.dirname(fileName); dir.length >= root.length; dir = path.dirname(dir)) dirs.push(dir);
    return dirs;
  }));
  host.directoryExists = ((directoryExists) => (dir) => ownDirs.has(path.normalize(dir)) || (directoryExists ? directoryExists(dir) : fs.existsSync(dir)))(host.directoryExists);

  const layerOf = (file) => {
    if (file === "workbench.ts") return "shell";
    if (file.startsWith("ui/")) return file.endsWith(".vue") ? "sfc" : "ui";
    if (file.startsWith("scripts/type-tests/browser/")) return "browserTest";
    if (file.startsWith("scripts/type-tests/server/")) return "serverTest";
    const listed = LISTED_LAYERS.find((name) => layers[name].has(file));
    if (listed) return listed;
    if (file === "server.js" || /^lib\/[^/]+\.m?[jt]s$/.test(file)) return "server";
    const [top, layer] = file.split("/");
    return (top === "app" && { core: "core", workspace: "workspace", components: "component", pages: "page" }[layer]) || "outside";
  };

  for (const file of files) {
    if (readFile(file) === undefined) problems.push(`${file}: cannot be read`);
  }
  const program = ts.createProgram(files.map(absolute), options, host);
  const where = (diagnostic) => {
    if (!diagnostic.file) return "";
    const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    return `${relative(diagnostic.file.fileName)}:${line + 1}:${character + 1}: `;
  };
  const report = (diagnostic) => problems.push(`${where(diagnostic)}${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);
  [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()].forEach(report);

  const graph = new Map();
  const compilerSources = program.getSourceFiles().filter(source => isOwn(source.fileName));
  const setupSources = ui.map(file => ts.createSourceFile(absolute(file), readView(file, readFile(file), problems),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
  for (const sourceFile of [...compilerSources, ...setupSources]) {
    const file = relative(sourceFile.fileName);
    const view = ui.includes(file);
    if (file.startsWith("app/") || layerOf(file) === "shell") checkSuppression(file, sourceFile.text, problems);
    // Vue checks the original project, never the setup-script fragments.
    if (!view) program.getSyntacticDiagnostics(sourceFile).forEach(report);
    const imports = sourceFile.statements.filter(ts.isImportDeclaration);
    const isExported = (statement) => ts.canHaveModifiers(statement)
      && (ts.getModifiers(statement) || []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (layerOf(file) === "classic") {
      if (sourceFile.statements.some((statement) => ts.isImportDeclaration(statement)
        || ts.isImportEqualsDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isExportAssignment(statement) || isExported(statement))) {
        problems.push(`${file}: a classic script cannot import or export; the page runs it as a script`);
      }
      // moduleDetection: force accepts top-level await. Parse the code the
      // browser actually receives with the Script goal, without executing it.
      try {
        new Script(stripTypeScriptTypes(sourceFile.text, { mode: "strip" }), { filename: file });
      } catch (error) {
        problems.push(`${file}: invalid classic script after stripping: ${error.message}`);
      }
    }
    const inImport = (position) => imports.some((statement) => position >= statement.getStart(sourceFile) && position < statement.end);
    for (const diagnostic of view ? [] : program.getSemanticDiagnostics(sourceFile)) {
      if (isTypeScript(file) || MISSING_NAME.has(diagnostic.code) || MISSING_IMPORT.has(diagnostic.code) || (UNUSED.has(diagnostic.code) && inImport(diagnostic.start))) {
        report(diagnostic);
      }
    }

    // All module references follow the same path and layer rules. Only static runtime
    // dependencies determine the order in which the modules initialize.
    const targets = [];
    function checkReference(literal, kind) {
      if (!literal || !ts.isStringLiteralLike(literal)) {
        problems.push(`${file}: import() requires a literal module path so its layer can be checked`);
        return;
      }
      const specifier = literal.text;
      if (view && specifier === "vue") return;
      if (specifier.startsWith("node:") && ALLOWED[layerOf(file)]?.has("server")) return;
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
        problems.push(`${file}: imports "${specifier}"; modules import each other by relative path`);
        return;
      }
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      if (target.startsWith("../") || !exists(target)) {
        problems.push(`${file}: imports "${specifier}", which is not a file; the path must name it exactly, extension and case included`);
        return;
      }
      if (kind === "static") targets.push(target);
      if (!isOwn(absolute(target)) && !ui.includes(target)) problems.push(`${file}: imports ${target} outside this project's root files`);
      const from = layerOf(file);
      const to = layerOf(target);
      if (file === "ui/application.ts" && target === "workbench.ts") return;
      if (from === "shell" && to === "ui" && kind === "type") return;
      if ((from === "ui" || from === "sfc") && to === "page" && kind === "type") return;
      if (from === "sfc" && to === "workspace" && kind === "type") return;
      if (target === "workbench.ts") {
        problems.push(`${file}: imports workbench.ts; the shell passes what others need through init(shell)`);
      } else if ((target === "lib/api-contract.mts" || target === "lib/analysis-contract.mts") && kind !== "type") {
        problems.push(`${file}: the API contract is type-only; use import type`);
      } else if (to === "workspace" && (from === "page" || from === "component")) {
        if (kind !== "type") problems.push(`${file}: a ${from} module may only import workspace types; the shell supplies operations`);
      } else if (to === "server" && !ALLOWED[from]?.has("server")) {
        problems.push(`${file}: imports ${target}, which is not a shared module (${BROWSER_CONFIG} and ${SERVER_CONFIG} both list them)`);
      } else if (!ALLOWED[from]?.has(to)) {
        problems.push(`${file}: a ${from} module imports the ${to} module ${target}`);
      }
    }
    function visitReference(node) {
      if ((view || file.startsWith("app/") || layerOf(file) === "shell") && node.kind === ts.SyntaxKind.AnyKeyword) {
        problems.push(`${file}: explicit any in application code`);
      }
      if (ts.isImportDeclaration(node)) {
        checkReference(node.moduleSpecifier, node.importClause?.isTypeOnly ? "type" : "static");
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        checkReference(node.moduleSpecifier, node.isTypeOnly ? "type" : "static");
      } else if (ts.isImportTypeNode(node)) {
        checkReference(node.argument.literal, "type");
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkReference(node.arguments[0], "dynamic");
      } else if (ts.isPropertyAssignment(node) && node.name.text === "workerUrl"
        && (layerOf(file) === "shell" || layerOf(file) === "helper")) {
        // The application and helper pages start the map worker by URL, not import.
        if (!ts.isStringLiteralLike(node.initializer)) {
          problems.push(`${file}: workerUrl requires a literal worker entry`);
        } else if (!layers.worker.has(node.initializer.text)) {
          problems.push(`${file}: ${node.initializer.text} must be a worker entry in ${WORKER_CONFIG}`);
        }
      }
      ts.forEachChild(node, visitReference);
    }
    visitReference(sourceFile);
    graph.set(file, targets);
  }

  if (ui.includes("ui/main.ts")) {
    const reached = new Set();
    function visitView(file) {
      if (reached.has(file)) return;
      reached.add(file);
      for (const target of graph.get(file) ?? []) visitView(target);
    }
    visitView("ui/main.ts");
    for (const file of ui) {
      if (file.endsWith(".vue") && !reached.has(file)) problems.push(`${file}: unreachable component from ui/main.ts`);
    }
  }

  // A cycle leaves one module uninitialized while the other's top-level code runs.
  const state = new Map();
  const stack = [];
  const visit = (file) => {
    state.set(file, "open");
    stack.push(file);
    for (const target of graph.get(file) || []) {
      if (state.get(target) === "open") {
        problems.push(`import cycle: ${[...stack.slice(stack.indexOf(target)), target].join(" -> ")}`);
      } else if (!state.has(target) && graph.has(target)) {
        visit(target);
      }
    }
    stack.pop();
    state.set(file, "done");
  };
  [...graph.keys()].forEach((file) => state.has(file) || visit(file));
  return problems;
}

// Each counter-example is a few files and the problem the check must report for it. In all of them
// lib/s.mts is a shared module, lib/b.mts a browser one, lib/g.mts geometry, lib/w.mts the worker,
// lab.ts a helper page, first.ts a classic script and lib/server.mts a server module.
const BROWSER_LIB = { "lib/b.mts": "export const b = 1;\n" };
const GEOMETRY = { "lib/g.mts": "export const g = 1;\n" };
const CORE = { "app/core/a.js": "export const a = 1;\nexport const b = 2;\n" };
const TYPES = { "app/core/a.ts": "export interface Row { tag: string }\nexport const a = 1;\n" };
const WORKSPACE = { "app/workspace/w.ts": "export interface Draft { lemma: string }\nexport const load = () => 1;\n" };
const SERVER = { "lib/server.mts": "export interface Secret { key: string }\nexport const secret = 1;\n" };
const CACHE = { "lib/s.mts": fs.readFileSync(path.join(ROOT_DIR, "lib/query-page-cache.mts"), "utf8") };
const setup = code => `<script setup lang="ts">
${code}
</script><template><p>Demo</p></template>`;
const COUNTER_EXAMPLES = [
  ["server import from a Vue setup script", { ...SERVER, "ui/View.vue": setup('import "../lib/server.mts"') }, /imports lib\/server.mts/],
  ["an SFC bypassing the application", { ...WORKSPACE, "ui/View.vue": setup('import "../app/workspace/w.ts"') }, /sfc module imports the workspace/],
  ["a page importing an SFC type", { "ui/View.vue": setup(""), "app/pages/p.ts": 'import type { X } from "../../ui/View.vue"' }, /a page module imports the sfc/],
  ["a component cycle", { "ui/A.vue": setup('import "./B.vue"'), "ui/B.vue": setup('import "./A.vue"') }, /import cycle/],
  ["an unreachable Vue view", { "ui/main.ts": "", "ui/A.vue": setup("") }, /unreachable component/],
  ["a JS setup script", { "ui/View.vue": '<script setup>const a = 1</script><template>{{a}}</template>' }, /TypeScript setup/],
  ["SFC raw HTML", { "ui/View.vue": setup("").replace("<p>", '<p v-html="html">') }, /unsafe template HTML/],
  ["an unchecked workspace", { "app/workspace/view.ts": "// @ts-nocheck\nexport const value = 0;" }, /type suppression/],
  ["an unchecked shell", { "workbench.ts": "// @ts-ignore\nexport const value = 0;" }, /type suppression/],
  ["a composable using explicit any", { "ui/view.ts": "const draft: any = null" }, /explicit any/],
  ["an SFC type suppression", { "ui/View.vue": setup("// @ts-ignore") }, /type suppression/],
  ["a Vue script importing an npm package other than Vue", { "ui/view.ts": 'import "vendor"' }, /imports "vendor"/],
  ["a Vue setup script importing a missing component", { "ui/A.vue": setup('import "./B.vue"') }, /not a file/],
  ["the application importing a type test", {
    "scripts/type-tests/browser/check.ts": "export type Name = string;",
    "app/core/a.ts": 'export type { Name } from "../../scripts/type-tests/browser/check.ts";',
  }, /a core module imports the browserTest module/],
  ["a page importing workspace operations", { ...WORKSPACE, "app/pages/p.js": 'export { load } from "../workspace/w.ts";' }, /a page module may only import workspace types/],
  ["a component loading workspace operations", { ...WORKSPACE, "app/components/c.ts": 'export const start = () => import("../workspace/w.ts");' }, /a component module may only import workspace types/],
  ["a core module importing a workspace type", { ...WORKSPACE, "app/core/a.ts": 'export type Draft = import("../workspace/w.ts").Draft;' }, /a core module imports the workspace module/],
  ["the workspace importing a page", { "app/pages/p.ts": "export const render = () => 1;", "app/workspace/w.ts": 'export { render } from "../pages/p.ts";' }, /a workspace module imports the page module/],
  ["the workspace importing a component type", { "app/components/c.ts": "export type Form = string;", "app/workspace/w.ts": 'export type { Form } from "../components/c.ts";' }, /a workspace module imports the component module/],
  ["the workspace importing a browser module", { ...BROWSER_LIB, "app/workspace/w.ts": 'export { b } from "../../lib/b.mts";' }, /a workspace module imports the browser module/],
  ["a runtime import of the API contract", { "lib/api-contract.mts": "export type Id = string;", "app/core/a.ts": 'import "../../lib/api-contract.mts";' }, /the API contract is type-only/],
  ["a runtime import of widget types", { "lib/analysis-contract.mts": "export type Id = string;", "app/core/a.ts": 'import "../../lib/analysis-contract.mts";' }, /the API contract is type-only/],
  ["a worker URL missing from the worker project", { "workbench.ts": 'export const options = { workerUrl: "lib/unlisted.mts" };' }, /lib\/unlisted.mts must be a worker entry/],
  ["a computed worker URL", { "lab.ts": 'const url = "lib/w.mts"; export const options = { workerUrl: url };' }, /workerUrl requires a literal worker entry/],
  ["wrong cache transform in a variable", { ...CACHE, "app/core/b.ts": `
    import { QueryPageCache } from "../../lib/s.mts";
    const options = { key: "x", load: () => 1, transform: (n: number) => String(n) };
    new QueryPageCache<number>().load(options);
  ` }, /No overload matches this call/],
  ["dynamic import against the layers", { ...TYPES, "app/pages/p.js": "export default {};", "app/core/b.js": 'export const load = () => import("../pages/p.js");' }, /a core module imports the page module/],
  ["dynamic import with a wrong extension", { ...TYPES, "app/core/b.ts": 'export const load = () => import("./a.js");' }, /imports ".\/a.js", which is not a file/],
  ["computed import path", { "app/core/b.js": "export const load = path => import(path);" }, /import\(\) requires a literal module path/],
  ["inline import of a server type", { ...SERVER, "lib/s.mts": 'export type Row = import("./server.mts").Secret;' }, /imports lib\/server.mts, which is not a shared module/],
  ["typeof import with a wrong extension", { ...TYPES, "app/core/b.ts": 'export type A = typeof import("./a.js");' }, /imports ".\/a.js", which is not a file/],
  ["a name that is not declared", { ...CORE, "app/pages/p.js": "export default { id: missing };\n" }, /Cannot find name 'missing'/],
  ["a misspelled name", { ...CORE, "app/pages/p.js": "const total = 1;\nexport default totl;\n" }, /Cannot find name 'totl'. Did you mean 'total'/],
  ["a shorthand property", { ...CORE, "app/pages/p.js": "export default { a };\n" }, /shorthand property 'a'/],
  ["an exported name that does not exist", { ...CORE, "app/pages/p.js": 'import { c } from "../core/a.js";\nexport default c;\n' }, /no exported member 'c'/],
  ["a module that does not exist", { ...CORE, "app/pages/p.js": 'import { a } from "../core/gone.js";\nexport default a;\n' }, /imports "..\/core\/gone.js", which is not a file/],
  ["a default import of a module without one", { ...CORE, "app/pages/p.js": 'import a from "../core/a.js";\nexport default a;\n' }, /has no default export/],
  ["one unused name in an import", { ...CORE, "app/pages/p.js": 'import { a, b } from "../core/a.js";\nexport default a;\n' }, /'b' is declared but its value is never read/],
  ["an import none of whose names is used", { ...CORE, "app/pages/p.js": 'import { a, b } from "../core/a.js";\nexport default 1;\n' }, /All imports in import declaration are unused/],
  ["a syntax error", { ...CORE, "app/pages/p.js": "export default (;\n" }, /app\/pages\/p.js:1:\d+: Expression expected/],
  ["a file that cannot be read", { ...CORE, "app/pages/p.js": undefined }, /app\/pages\/p.js: cannot be read/],
  ["core importing a component", { ...CORE, "app/components/c.js": "export const C = {};\n", "app/core/b.js": 'import { C } from "../components/c.js";\nexport const b = C;\n' }, /a core module imports the component module app\/components\/c.js/],
  ["a page importing a page", { ...CORE, "app/pages/q.js": "export default {};\n", "app/pages/p.js": 'import q from "./q.js";\nexport default q;\n' }, /a page module imports the page module app\/pages\/q.js/],
  ["a multi-line import against the layers", { ...CORE, "app/components/c.js": "export const C = {};\n", "app/core/b.js": 'import {\n  // the component\n  C,\n} from "../components/c.js";\nexport const b = C;\n' }, /a core module imports the component module/],
  ["a re-export against the layers", { ...CORE, "app/pages/q.js": "export default {};\n", "app/core/b.js": 'export { default } from "../pages/q.js";\n' }, /a core module imports the page module app\/pages\/q.js/],
  ["importing workbench.ts", { ...CORE, "workbench.ts": "export const shell = 1;\n", "app/components/c.js": 'import { shell } from "../../workbench.ts";\nexport const C = shell;\n' }, /imports workbench.ts/],
  ["an import cycle", { "app/core/a.js": 'import { b } from "./b.js";\nexport const a = () => b;\n', "app/core/b.js": 'import { a } from "./a.js";\nexport const b = () => a;\n' }, /import cycle: app\/core\/([ab]).js -> app\/core\/(?!\1)[ab].js -> app\/core\/\1.js/],
  ["a type error in TypeScript", { ...TYPES, "app/pages/p.ts": 'import { a } from "../core/a.ts";\nexport default { id: a.toUpperCase() };\n' }, /Property 'toUpperCase' does not exist on type '1'/],
  ["an implicit any in TypeScript", { "app/core/b.ts": "export function f(value) {\n  return value;\n}\n" }, /Parameter 'value' implicitly has an 'any' type/],
  ["an enum", { "app/core/b.ts": "export enum Mode { List }\n" }, /not allowed when 'erasableSyntaxOnly' is enabled/],
  ["a type imported without import type", { ...TYPES, "app/core/b.ts": 'import { Row } from "./a.ts";\nexport const row: Row = { tag: "" };\n' }, /must be imported using a type-only import/],
  ["a .ts file imported as .js", { ...TYPES, "app/core/b.ts": 'import { a } from "./a.js";\nexport const b = a;\n' }, /imports ".\/a.js", which is not a file/],
  ["an import without its extension", { ...TYPES, "app/core/b.ts": 'import { a } from "./a";\nexport const b = a;\n' }, /imports ".\/a", which is not a file/],
  ["an import whose case differs", { ...TYPES, "app/core/b.ts": 'import { a } from "./A.ts";\nexport const b = a;\n' }, /imports ".\/A.ts", which is not a file/],
  ["a page importing a server module", { ...SERVER, "app/pages/p.js": 'import { secret } from "../../lib/server.mts";\nexport default secret;\n' }, /imports lib\/server.mts, which is not a shared module/],
  ["a shared module importing a server type", { ...SERVER, "lib/s.mts": 'import type { Secret } from "./server.mts";\nexport const s: Secret = { key: "" };\n' }, /lib\/s.mts: imports lib\/server.mts, which is not a shared module/],
  ["a shared module importing app/", { ...TYPES, "lib/s.mts": 'import { a } from "../app/core/a.ts";\nexport const s = a;\n' }, /a shared module imports the core module app\/core\/a.ts/],
  ["a shared module importing node:", { "lib/s.mts": 'import path from "node:path";\nexport const s = path.sep;\n' }, /lib\/s.mts: imports "node:path"/],
  ["a shared module importing a browser module", { ...BROWSER_LIB, "lib/s.mts": 'import { b } from "./b.mts";\nexport const s = b;\n' }, /a shared module imports the browser module lib\/b.mts/],
  ["geometry importing a browser module", { ...BROWSER_LIB, "lib/g.mts": 'import { b } from "./b.mts";\nexport const g = b;\n' }, /a geometry module imports the browser module lib\/b.mts/],
  ["app/ importing the worker", { "lib/w.mts": "export const w = 1;\n", "app/core/b.ts": 'import { w } from "../../lib/w.mts";\nexport const b = w;\n' }, /a core module imports the worker module lib\/w.mts/],
  ["a helper page importing app/", { ...TYPES, "lab.ts": 'import { a } from "./app/core/a.ts";\nconsole.log(a);\n' }, /a helper module imports the core module app\/core\/a.ts/],
  ["a helper page importing a server module", { ...SERVER, "lab.ts": 'import { secret } from "./lib/server.mts";\nconsole.log(secret);\n' }, /lab.ts: imports lib\/server.mts, which is not a shared module/],
  ["a classic script with an import", { "lib/s.mts": "export const s = 1;\n", "first.ts": 'import { s } from "./lib/s.mts";\nconsole.log(s);\n' }, /first.ts: a classic script cannot import or export/],
  ["a classic script with an export", { "first.ts": "export const first = 1;\n" }, /first.ts: a classic script cannot import or export/],
  ["a classic script with top-level await", { "first.ts": "await Promise.resolve();\n" }, /invalid classic script after stripping/],
  ["a classic script with import.meta", { "first.ts": "console.log(import.meta.url);\n" }, /invalid classic script after stripping/],
];
// The same, checked with the worker's options.
const WORKER_COUNTER_EXAMPLES = [
  ["the worker using the DOM", { "lib/w.mts": "export const title = document.title;\n" }, /Cannot find name 'document'/],
  ["geometry using the DOM", { "lib/g.mts": "export const body = () => document.body;\n" }, /Cannot find name 'document'/],
  ["the worker importing a browser module", { ...BROWSER_LIB, "lib/w.mts": 'import { b } from "./b.mts";\nexport const w = b;\n' }, /a worker module imports the browser module lib\/b.mts/],
  ["the worker importing app/", { ...TYPES, "lib/w.mts": 'import { a } from "../app/core/a.ts";\nexport const w = a;\n' }, /a worker module imports the core module app\/core\/a.ts/],
];
const WORKER_ACCEPTED = [
  ["the worker importing geometry and posting with a transfer list", { ...GEOMETRY, "lib/w.mts": 'import { g } from "./g.mts";\nself.addEventListener("message", () => self.postMessage(new Uint8Array([g]).buffer, []));\n' }],
];
// The same, checked with the server's options.
const SERVER_COUNTER_EXAMPLES = [
  ["the server importing a type test", {
    "scripts/type-tests/server/check.mts": "export const test = 0;",
    "lib/server.mts": 'export { test } from "../scripts/type-tests/server/check.mts";',
  }, /a server module imports the serverTest module/],
  ["a server module using the DOM", { "lib/server.mts": "export const title = document.title;\n" }, /Cannot find name 'document'/],
  ["a server module importing app/", { ...TYPES, "lib/server.mts": 'import { a } from "../app/core/a.ts";\nexport const b = a;\n' }, /a server module imports the core module app\/core\/a.ts/],
  ["a name that is not declared in server JavaScript", { "server.js": "module.exports = missing;\n" }, /Cannot find name 'missing'/],
  ["a server module importing a module that does not exist", { "lib/server.mts": 'import gone from "./gone.js";\nexport const b = gone;\n' }, /imports ".\/gone.js", which is not a file/],
  ["a server module importing a browser module", { ...BROWSER_LIB, "lib/server.mts": 'import { b } from "./b.mts";\nexport const s = b;\n' }, /a server module imports the browser module lib\/b.mts/],
];
const SERVER_ACCEPTED = [
  ["a server type test using the real server module", {
    ...SERVER,
    "scripts/type-tests/server/check.mts": 'export type { Secret } from "../../../lib/server.mts";',
  }],
  ["a server module importing node:, CommonJS and a shared module", {
    "lib/s.mts": "export interface Row { tag: string }\n",
    "lib/c.js": "module.exports = { count: 1 };\n",
    "lib/server.mts": 'import path from "node:path";\nimport c from "./c.js";\nimport type { Row } from "./s.mts";\nexport const row: Row = { tag: path.sep + c.count };\n',
  }],
];
// Valid calls and dependencies that must not be rejected.
const ACCEPTED = [
  ["a Vue setup script using a composable, a workspace type and a Vue import", {
    ...WORKSPACE,
    "ui/main.ts": 'import "./A.vue"',
    "ui/A.vue": setup('import "./view.ts"; import type { Draft } from "../app/workspace/w.ts";'),
    "ui/view.ts": 'import { reactive } from "vue";',
  }],
  ["the shell injects workspace operations, pages and components only refer to types", {
    ...TYPES,
    "lib/s.mts": "export type Id = string;",
    "app/workspace/w.ts": 'import { a } from "../core/a.ts"; import type { Id } from "../../lib/s.mts"; export const load = (id: Id) => id + a;',
    "app/pages/p.ts": 'import type { load } from "../workspace/w.ts"; export type Read = typeof load;',
    "app/components/c.ts": 'export type Read = typeof import("../workspace/w.ts").load;',
    "workbench.ts": 'import { load } from "./app/workspace/w.ts"; export const config = { load, workerUrl: "lib/w.mts" };',
  }],
  ["cache loads with and without a transform", { ...CACHE, "app/core/b.ts": `
    import { QueryPageCache } from "../../lib/s.mts";
    const cache = new QueryPageCache<number>();
    cache.load({ key: "x", load: () => 1 });
    cache.load({ key: "y", load: async () => "2", transform: s => s.length });
  ` }],
  ["a lazy return import and an inline type", {
    "app/core/a.ts": 'export const load = () => import("./b.ts"); export type B = import("./b.ts").B;',
    "app/core/b.ts": 'import { load } from "./a.ts"; export type B = typeof load;',
  }],
  ["a type error in JavaScript", { ...CORE, "app/pages/p.js": 'import { a } from "../core/a.js";\nexport default a.toUpperCase();\n' }],
  ["a cycle through import type", { "app/core/a.ts": 'import type { B } from "./b.ts";\nexport interface A { b?: B }\nexport const a = 1;\n', "app/core/b.ts": 'import { a } from "./a.ts";\nexport interface B { a: number }\nexport const b = a;\n' }],
  ["front-end code importing the browser, geometry and shared modules", {
    ...GEOMETRY,
    "lib/s.mts": "export const s = 1;\n",
    "lib/b.mts": 'import { g } from "./g.mts";\nimport { s } from "./s.mts";\nexport const b = g + s;\n',
    "app/core/a.ts": 'import { b } from "../../lib/b.mts";\nexport const a = b;\n',
    "lab.ts": 'import { b } from "./lib/b.mts";\nimport { g } from "./lib/g.mts";\nimport { s } from "./lib/s.mts";\nconsole.log(b, g, s);\n',
  }],
  ["a classic script without imports or exports", { "first.ts": "(() => {\n  const ready: string = \"\"; document.body.dataset.ready = ready;\n})();\n" }],
];

function checkCounterExamples(options, counterExamples, accepted) {
  const failures = [];
  const root = path.join(ROOT_DIR, ".counter-examples");
  const run = (files) => checkTypes({
    root,
    files: Object.keys(files).filter(file => !file.startsWith("ui/")),
    ui: Object.keys(files).filter(file => file.startsWith("ui/")),
    readFile: (file) => files[file],
    exists: (file) => files[file] !== undefined,
    layers: {
      shared: new Set(["lib/s.mts"]),
      browser: new Set(["lib/b.mts"]),
      geometry: new Set(["lib/g.mts"]),
      worker: new Set(["lib/w.mts"]),
      helper: new Set(["lab.ts"]),
      classic: new Set(["first.ts"]),
    },
    options,
  });
  for (const [name, files, expected] of counterExamples) {
    const problems = run(files);
    if (!problems.some((problem) => expected.test(problem))) {
      failures.push(`counter-example "${name}" was not reported as ${expected}; got: ${problems.join(" | ") || "nothing"}`);
    }
  }
  for (const [name, files] of accepted) {
    const problems = run(files);
    if (problems.length) failures.push(`${name} was reported: ${problems.join(" | ")}`);
  }
  return failures;
}

// Whether a file has exactly this path, each segment compared with the folder's own listing, so
// that a case difference counts on a case-insensitive file system too.
function existsExactly(file) {
  let entry = ROOT_DIR;
  for (const segment of file.split("/")) {
    if (!fs.statSync(entry).isDirectory() || !fs.readdirSync(entry).includes(segment)) return false;
    entry = path.join(entry, segment);
  }
  return fs.statSync(entry).isFile();
}

const browser = readConfig(BROWSER_CONFIG);
const worker = readConfig(WORKER_CONFIG);
const server = readConfig(SERVER_CONFIG);
const layers = readLayers(browser, worker, server);
const ui = viewProject();
const coverageCases = [
  ["app/pages/unchecked.js", /app modules must use TypeScript/],
  ["ui/Excluded.vue", /missing TypeScript or SFC root/],
  ["forgotten.ts", /not listed or included/],
  ["scripts/nested/types.d.ts", /not listed or included/],
  ["lib/w.mts", /not listed or included/],
  ["first.ts", /missing from tsconfig.browser/],
];
const empty = { files: [] };
const missing = checkCoverage(coverageCases.map(([file]) => file), empty, empty, { files: ["first.ts"] }, ["first.ts"]);
const selfCheck = [
  ...coverageCases.filter(([file, message]) => !missing.some((problem) => problem.startsWith(file + ":") && message.test(problem)))
    .map(([file]) => `coverage check did not report ${file}`),
  ...checkCounterExamples(browser.options, COUNTER_EXAMPLES, ACCEPTED),
  ...checkCounterExamples(worker.options, WORKER_COUNTER_EXAMPLES, WORKER_ACCEPTED),
  ...checkCounterExamples(server.options, SERVER_COUNTER_EXAMPLES, SERVER_ACCEPTED),
];
if (selfCheck.length) {
  console.error(["The type check does not report its counter-examples:", ...selfCheck].join("\n  "));
  process.exit(1);
}
const readFile = (file) => {
  try {
    return fs.readFileSync(path.join(ROOT_DIR, file), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
};
const coverage = checkCoverage(sourceFiles(), browser, worker, server, ["workbench.ts", "ui/main.ts", ...layers.classic, ...layers.helper], ui);
const problems = [...coverage, ...[browser, worker, server].flatMap(({ options, files }) => checkTypes({
  root: ROOT_DIR, files, readFile, exists: existsExactly, layers, options, ui: files === browser.files ? ui : [],
}))];
if (problems.length) {
  console.error([...new Set(problems)].join("\n"));
  console.error(`\n${new Set(problems).size} type check problem(s).`);
  process.exit(1);
}
const modules = ({ files }) => files.filter((file) => !file.endsWith(".d.ts")).length;
const cases = [coverageCases, COUNTER_EXAMPLES, ACCEPTED, WORKER_COUNTER_EXAMPLES, WORKER_ACCEPTED, SERVER_COUNTER_EXAMPLES, SERVER_ACCEPTED]
  .reduce((total, list) => total + list.length, 0);
console.log(`Type checks passed (${modules(browser)} browser, ${ui.length} Vue project files, ${modules(worker)} worker and ${modules(server)} server modules, ${cases} cases).`);
