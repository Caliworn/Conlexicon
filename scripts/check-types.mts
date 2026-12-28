#!/usr/bin/env node
// Check production TypeScript under its actual browser, server and worker
// options. tsc checks tools and Playwright, vue-tsc checks templates separately.
// Each project has explicit roots. Production imports also follow the layer and cycle rules.
// Counter-examples exercise both accepted and rejected inputs.
// See docs/APP_SHELL_SPEC.md 5.8 and scripts/browser-globals.d.ts.
import fs from "node:fs";
import path from "node:path";
import { Script } from "node:vm";
import ts from "typescript";
import { parse as parseSfc } from "vue/compiler-sfc";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const BROWSER_CONFIG = "tsconfig.browser.json";
const VUE_CONFIG = "tsconfig.vue.json";
const WORKER_CONFIG = "tsconfig.worker.json";
const SERVER_CONFIG = "tsconfig.server.json";
const TOOLS_CONFIG = "tsconfig.tools.json";
const E2E_CONFIG = "tsconfig.e2e.json";
const PAGES = ["index.html", "liquid-glass-lab.html", "control-gallery.html", "layered-acrylic-lab.html"];

// The declaration files of the compiler and of Node, parsed once for all the programs: each case is
// a program of its own, and lib.dom.d.ts alone takes a large part of a second to parse.
const librarySources = new Map<string, ts.SourceFile | undefined>();

interface Project { files: string[]; options: ts.CompilerOptions }
type Roots = Pick<Project, "files">;
type Production = { browser: Roots; worker: Roots; server: Roots };
type Development = { tools: Roots; e2e: Roots };
const LISTED_LAYERS = ["classic", "helper", "shared", "browser", "geometry", "worker"] as const;
type ListedLayer = typeof LISTED_LAYERS[number];
type Layers = Record<ListedLayer, ReadonlySet<string>>;
type Layer = ListedLayer | "core" | "workspace" | "component" | "page" | "shell" | "ui" | "sfc"
  | "browserTest" | "server" | "serverTest" | "outside";
const APP_LAYERS: Record<string, Layer> = {
  core: "core", workspace: "workspace", components: "component", pages: "page",
};
const FRONT_END_LIB: Layer[] = ["shared", "browser", "geometry"];
const ALLOWED: Record<Layer, ReadonlySet<Layer>> = {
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
  classic: new Set<Layer>(),
  server: new Set(["server", "shared"]),
  serverTest: new Set(["server", "shared"]),
  outside: new Set<Layer>(),
};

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
  const templates: Record<string, unknown> | undefined = config.config.vueCompilerOptions;
  checkOptions(VUE_CONFIG, parsed.options);
  if (!templates?.strictTemplates
    || ["checkUnknownProps", "checkUnknownEvents", "checkUnknownDirectives", "checkUnknownComponents", "strictVModel"]
      .some(option => templates[option] === false)) {
    throw new Error("Vue scripts and templates must use strict checks");
  }
  return files;
}

function checkSuppression(file: string, source: string, problems: string[]) {
  if (/@(?:ts|vue)-(?:ignore|nocheck|skip|expect-error)\b/.test(source)) problems.push(`${file}: unexpected type suppression`);
}

function readView(file: string, source: string, problems: string[]) {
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

// Discover roots independently. The compiler's include globs skip *.min.js
// and hidden files. Walk source directories without following directory links
// or entering local data, dependencies, generated output or private tools.
const excludedDirectories = new Set(["data", "dist/conlexicon", "dist/server", "electron-shell", "lib/vendor"]);
function sourceFiles(directory = ""): string[] {
  return fs.readdirSync(path.join(ROOT_DIR, directory), { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "test-results"
        || excludedDirectories.has(file)) return [];
      return sourceFiles(file);
    }
    return /\.(?:[cm]?[jt]s|[jt]sx|vue)$/i.test(file) ? [file] : [];
  });
}

function checkCoverage(
  sources: string[], { browser, worker, server }: Production, pageScripts: string[], ui: string[], { tools, e2e }: Development,
) {
  const problems: string[] = [];
  const browserFiles = new Set([...browser.files, ...ui]);
  const serverFiles = new Set(server.files);
  const toolFiles = new Set(tools.files);
  // The E2E project shares the classic scripts' declarations with the browser.
  const testFiles = new Set(e2e.files.filter(file => file !== "scripts/browser-globals.d.ts"));
  const listed = new Set([...browserFiles, ...worker.files, ...serverFiles, ...toolFiles, ...testFiles]);
  const frontEnd = new Set(pageScripts);
  for (const file of sources) {
    if (file === "server.js") continue; // One-line CommonJS bootstrap, exercised by check-default-repository.
    if (/\.(?:[cm]?js|jsx)$/i.test(file)) problems.push(`${file}: use TypeScript for project code`);
    if (!listed.has(file)) problems.push(`${file}: not listed or included in any TypeScript project`);
    if (file.startsWith("app/") && !file.endsWith(".ts")) problems.push(`${file}: app modules must use TypeScript`);
    if (file.startsWith("lib/") && !file.endsWith(".mts") && !file.endsWith(".ts")) problems.push(`${file}: lib modules must use TypeScript`);
    if (file.startsWith("ui/") && (!ui.includes(file) || !/\.(?:ts|vue)$/.test(file))) problems.push(`${file}: missing TypeScript or SFC root in ${VUE_CONFIG}`);
    if (file.startsWith("ui/") || file.startsWith("app/") || file.startsWith("scripts/type-tests/browser/") || file === "scripts/browser-globals.d.ts") frontEnd.add(file);
    if (file.startsWith("scripts/type-tests/server/") && !serverFiles.has(file)) problems.push(`${file}: missing from ${SERVER_CONFIG}`);
    const tool = file === "vite.config.mts" ||
      (file.startsWith("scripts/") && file.endsWith(".mts") && !file.startsWith("scripts/type-tests/server/"));
    if (tool && !toolFiles.has(file)) {
      problems.push(`${file}: missing from ${TOOLS_CONFIG}`);
    }
    if (file === "playwright.config.ts" || file.startsWith("e2e/")) {
      if (!file.endsWith(".ts") || !testFiles.has(file)) problems.push(`${file}: missing TypeScript root in ${E2E_CONFIG}`);
    }
  }
  for (const file of frontEnd) {
    if (!browserFiles.has(file)) problems.push(`${file}: missing from ${BROWSER_CONFIG}`);
    if (serverFiles.has(file)) problems.push(`${file}: ${SERVER_CONFIG} must exclude the browser script`);
  }
  for (const file of worker.files) {
    if (serverFiles.has(file)) problems.push(`${file}: ${SERVER_CONFIG} must exclude it; it runs in the browser and the worker only`);
  }
  for (const file of [...toolFiles, ...testFiles]) {
    if (toolFiles.has(file) && testFiles.has(file)) problems.push(`${file}: duplicate tools and Playwright roots`);
    if (serverFiles.has(file) || browserFiles.has(file) || worker.files.includes(file)) {
      problems.push(`${file}: tools and browser tests must not be production roots`);
    }
  }
  return problems;
}

function checkOptions(config: string, options: ts.CompilerOptions) {
  const strictFlags = [
    "alwaysStrict", "noImplicitAny", "noImplicitThis", "strictBindCallApply", "strictBuiltinIteratorReturn",
    "strictFunctionTypes", "strictNullChecks", "strictPropertyInitialization", "useUnknownInCatchVariables",
  ] as const;
  if (!options.strict || !options.noEmit || !options.erasableSyntaxOnly || !options.verbatimModuleSyntax
    || !options.allowImportingTsExtensions || !options.noUnusedLocals || options.allowJs || options.noCheck
    || options.skipLibCheck || strictFlags.some(flag => options[flag] === false)) {
    throw new Error(`${config}: inherit the strict TypeScript options from tsconfig.base.json`);
  }
}

// A config's options and the files it lists or includes, relative to root.
function readConfig(config: string): Project {
  const parsed = ts.getParsedCommandLineOfConfigFile(path.join(ROOT_DIR, config), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
    },
  });
  if (!parsed) throw new Error(`Could not load ${config}`);
  if (parsed.errors.length) {
    throw new Error(parsed.errors.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")).join("\n"));
  }
  checkOptions(config, parsed.options);
  const relative = (fileName: string) => path.relative(ROOT_DIR, fileName).split(path.sep).join("/");
  return { options: parsed.options, files: parsed.fileNames.map(relative) };
}

// The layers of the lib/ modules, from the configs that list them, and of the pages' scripts, from
// their script tags: own scripts without type="module" are classic, the module entries other than
// workbench.ts are the helper pages'.
function readLayers({ browser, worker, server }: Production): Layers {
  const lib = (files: string[]) => new Set(files.filter(file => /^lib\/[^/]+\.m?ts$/.test(file)));
  const browserLib = lib(browser.files);
  const workerLib = lib(worker.files);
  const serverFiles = new Set(server.files);
  const scripts = PAGES.flatMap((page) => [...fs.readFileSync(path.join(ROOT_DIR, page), "utf8").matchAll(/<script\b([^>]*)>/g)]
    .map((match) => ({ src: match[1].match(/\bsrc="([^"]+)"/)?.[1], module: /\btype="module"/.test(match[1]) })))
    .filter((script): script is { src: string; module: boolean } =>
      script.src !== undefined && script.src !== "" && !script.src.startsWith("lib/vendor/"));
  const classic = new Set(scripts.filter((script) => !script.module).map(({ src }) => src));
  const layers = {
    classic,
    helper: new Set(scripts.filter((script) => script.module && script.src !== "ui/main.ts").map(({ src }) => src)),
    shared: new Set([...browserLib].filter((file) => serverFiles.has(file))),
    geometry: new Set([...browserLib].filter((file) => workerLib.has(file))),
    worker: new Set([...workerLib].filter((file) => !browserLib.has(file))),
  };
  const browserOnly = [...browserLib].filter(file => !layers.shared.has(file) && !layers.geometry.has(file) && !classic.has(file));
  return { ...layers, browser: new Set(browserOnly) };
}

interface CheckInput extends Project {
  root: string;
  readFile(file: string): string | undefined;
  exists(file: string): boolean;
  layers: Layers;
  ui?: string[];
}

// Run the very same checks on disk and on isolated in-memory fixtures.
function checkTypes({ root, files, readFile, exists, layers, options, ui = [] }: CheckInput) {
  const problems: string[] = [];
  const relative = (fileName: string) => path.relative(root, fileName).split(path.sep).join("/");
  const absolute = (file: string) => path.join(root, file);
  const host = ts.createCompilerHost(options);
  const ownFiles = new Set(files.map((file) => path.normalize(absolute(file))));
  const isOwn = (fileName: string) => ownFiles.has(path.normalize(fileName));
  const read = host.readFile;
  host.readFile = (fileName) => (isOwn(fileName) ? readFile(relative(fileName)) : read(fileName));
  const getSourceFile = host.getSourceFile;
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    if (isOwn(fileName) || !/\/node_modules\/(?:typescript\/lib|@types\/node|undici-types)\//.test(fileName)) return getSourceFile(fileName, languageVersion, ...rest);
    if (!librarySources.has(fileName)) librarySources.set(fileName, getSourceFile(fileName, languageVersion, ...rest));
    return librarySources.get(fileName);
  };
  const fileExists = host.fileExists;
  host.fileExists = name => isOwn(name) ? readFile(relative(name)) !== undefined : fileExists(name);
  // Module resolution asks whether a folder exists before it looks for a file in it.
  const ownDirs = new Set([...ownFiles].flatMap((fileName) => {
    const dirs: string[] = [];
    for (let dir = path.dirname(fileName); dir.length >= root.length; dir = path.dirname(dir)) dirs.push(dir);
    return dirs;
  }));
  const directoryExists = host.directoryExists ?? fs.existsSync;
  host.directoryExists = dir => ownDirs.has(path.normalize(dir)) || directoryExists(dir);

  const layerOf = (file: string): Layer => {
    if (file === "workbench.ts") return "shell";
    if (file.startsWith("ui/")) return file.endsWith(".vue") ? "sfc" : "ui";
    if (file.startsWith("scripts/type-tests/browser/")) return "browserTest";
    if (file.startsWith("scripts/type-tests/server/")) return "serverTest";
    const listed = LISTED_LAYERS.find((name) => layers[name].has(file));
    if (listed) return listed;
    if (/^lib\/[^/]+\.m?ts$/.test(file)) return "server";
    const [top, layer] = file.split("/");
    return (top === "app" && APP_LAYERS[layer]) || "outside";
  };

  for (const file of files) {
    if (readFile(file) === undefined) problems.push(`${file}: cannot be read`);
  }
  const program = ts.createProgram(files.map(absolute), options, host);
  const where = (diagnostic: ts.Diagnostic) => {
    if (!diagnostic.file || diagnostic.start === undefined) return "";
    const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    return `${relative(diagnostic.file.fileName)}:${line + 1}:${character + 1}: `;
  };
  const report = (diagnostic: ts.Diagnostic) => problems.push(`${where(diagnostic)}${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`);
  [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()].forEach(report);

  const graph = new Map<string, string[]>();
  const compilerSources = program.getSourceFiles().filter(source => isOwn(source.fileName));
  const setupSources = ui.flatMap(file => {
    const source = readFile(file);
    if (source === undefined) {
      problems.push(`${file}: cannot be read`);
      return [];
    }
    return [ts.createSourceFile(absolute(file), readView(file, source, problems), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)];
  });
  for (const sourceFile of [...compilerSources, ...setupSources]) {
    const file = relative(sourceFile.fileName);
    const view = ui.includes(file);
    const production = !file.startsWith("scripts/type-tests/");
    if (!view && production) checkSuppression(file, sourceFile.text, problems);
    // Vue checks the original project, never the setup-script fragments.
    if (!view) program.getSyntacticDiagnostics(sourceFile).forEach(report);
    const isExported = (statement: ts.Statement) => ts.canHaveModifiers(statement)
      && (ts.getModifiers(statement) || []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (layerOf(file) === "classic") {
      if (sourceFile.statements.some((statement) => ts.isImportDeclaration(statement)
        || ts.isImportEqualsDeclaration(statement) || ts.isExportDeclaration(statement) || ts.isExportAssignment(statement) || isExported(statement))) {
        problems.push(`${file}: a classic script cannot import or export; the page runs it as a script`);
      }
      // moduleDetection: force accepts top-level await. Parse as a classic
      // script here, and check Vite's actual JS again during the build.
      try {
        const { outputText } = ts.transpileModule(sourceFile.text, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        });
        new Script(outputText, { filename: file });
      } catch (error) {
        problems.push(`${file}: invalid classic script after compilation: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!view) program.getSemanticDiagnostics(sourceFile).forEach(report);

    // All module references follow the same path and layer rules. Only static runtime
    // dependencies determine the order in which the modules initialize.
    const targets: string[] = [];
    function checkReference(literal: ts.Node | undefined, kind: "type" | "static" | "dynamic") {
      if (!literal || !ts.isStringLiteralLike(literal)) {
        problems.push(`${file}: import() requires a literal module path so its layer can be checked`);
        return;
      }
      const specifier = literal.text;
      if (view && specifier === "vue") return;
      if (specifier.startsWith("node:") && ALLOWED[layerOf(file)].has("server")) return;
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
      } else if (to === "server" && !ALLOWED[from].has("server")) {
        problems.push(`${file}: imports ${target}, which is not a shared module (${BROWSER_CONFIG} and ${SERVER_CONFIG} both list them)`);
      } else if (!ALLOWED[from].has(to)) {
        problems.push(`${file}: a ${from} module imports the ${to} module ${target}`);
      }
    }
    function visitReference(node: ts.Node) {
      if (production && node.kind === ts.SyntaxKind.AnyKeyword) {
        problems.push(`${file}: explicit any in application code`);
      }
      if (ts.isImportDeclaration(node)) {
        checkReference(node.moduleSpecifier, node.importClause?.isTypeOnly ? "type" : "static");
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        checkReference(node.moduleSpecifier, node.isTypeOnly ? "type" : "static");
      } else if (ts.isImportTypeNode(node)) {
        checkReference(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined, "type");
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkReference(node.arguments[0], "dynamic");
      } else if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))
        && node.name.text === "workerUrl"
        && (layerOf(file) === "shell" || layerOf(file) === "helper" || view)) {
        // The application and helper pages start the map worker by URL, not import.
        if (!ts.isStringLiteralLike(node.initializer)) {
          problems.push(`${file}: workerUrl requires a literal worker entry`);
        } else if (!node.initializer.text.endsWith(".mjs") || !layers.worker.has(node.initializer.text.replace(/\.mjs$/, ".mts"))) {
          problems.push(`${file}: ${node.initializer.text} must be a worker entry in ${WORKER_CONFIG}`);
        }
      }
      ts.forEachChild(node, visitReference);
    }
    visitReference(sourceFile);
    graph.set(file, targets);
  }

  if (ui.includes("ui/main.ts")) {
    const reached = new Set<string>();
    function visitView(file: string) {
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
  const state = new Map<string, "open" | "done">();
  const stack: string[] = [];
  const visit = (file: string) => {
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
type Fixture = Record<string, string | undefined>;
type CounterExample = [name: string, files: Fixture, expected: RegExp];
type Example = [name: string, files: Fixture];
const BROWSER_LIB = { "lib/b.mts": "export const b = 1;\n" };
const GEOMETRY = { "lib/g.mts": "export const g = 1;\n" };
const CORE = { "app/core/a.ts": "export const a = 1;\nexport const b = 2;\n" };
const TYPES = { "app/core/a.ts": "export interface Row { tag: string }\nexport const a = 1;\n" };
const WORKSPACE = { "app/workspace/w.ts": "export interface Draft { lemma: string }\nexport const load = () => 1;\n" };
const SERVER = { "lib/server.mts": "export interface Secret { key: string }\nexport const secret = 1;\n" };
const CACHE = { "lib/s.mts": fs.readFileSync(path.join(ROOT_DIR, "lib/query-page-cache.mts"), "utf8") };
const setup = (code: string) => `<script setup lang="ts">
${code}
</script><template><p>Demo</p></template>`;
const COUNTER_EXAMPLES: CounterExample[] = [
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
  ["a page importing workspace operations", { ...WORKSPACE, "app/pages/p.ts": 'export { load } from "../workspace/w.ts";' }, /a page module may only import workspace types/],
  ["a component loading workspace operations", { ...WORKSPACE, "app/components/c.ts": 'export const start = () => import("../workspace/w.ts");' }, /a component module may only import workspace types/],
  ["a core module importing a workspace type", { ...WORKSPACE, "app/core/a.ts": 'export type Draft = import("../workspace/w.ts").Draft;' }, /a core module imports the workspace module/],
  ["the workspace importing a page", { "app/pages/p.ts": "export const render = () => 1;", "app/workspace/w.ts": 'export { render } from "../pages/p.ts";' }, /a workspace module imports the page module/],
  ["the workspace importing a component type", { "app/components/c.ts": "export type Form = string;", "app/workspace/w.ts": 'export type { Form } from "../components/c.ts";' }, /a workspace module imports the component module/],
  ["the workspace importing a browser module", { ...BROWSER_LIB, "app/workspace/w.ts": 'export { b } from "../../lib/b.mts";' }, /a workspace module imports the browser module/],
  ["a runtime import of the API contract", { "lib/api-contract.mts": "export type Id = string;", "app/core/a.ts": 'import "../../lib/api-contract.mts";' }, /the API contract is type-only/],
  ["a runtime import of widget types", { "lib/analysis-contract.mts": "export type Id = string;", "app/core/a.ts": 'import "../../lib/analysis-contract.mts";' }, /the API contract is type-only/],
  ["a worker URL missing from the worker project", { "workbench.ts": 'export const options = { workerUrl: "lib/unlisted.mjs" };' }, /lib\/unlisted.mjs must be a worker entry/],
  ["a source URL in a composable", { "ui/view.ts": 'export const options = { workerUrl: "lib/w.mts" };' }, /lib\/w.mts must be a worker entry/],
  ["a computed worker URL", { "lab.ts": 'const url = "lib/w.mjs"; export const options = { workerUrl: url };' }, /workerUrl requires a literal worker entry/],
  ["wrong cache transform in a variable", { ...CACHE, "app/core/b.ts": `
    import { QueryPageCache } from "../../lib/s.mts";
    const options = { key: "x", load: () => 1, transform: (n: number) => String(n) };
    new QueryPageCache<number>().load(options);
  ` }, /No overload matches this call/],
  ["dynamic import against the layers", { ...TYPES, "app/pages/p.ts": "export default {};", "app/core/b.ts": 'export const load = () => import("../pages/p.ts");' }, /a core module imports the page module/],
  ["dynamic import with a wrong extension", { ...TYPES, "app/core/b.ts": 'export const load = () => import("./a.js");' }, /imports ".\/a.js", which is not a file/],
  ["computed import path", { "app/core/b.ts": "export const load = path => import(path);" }, /import\(\) requires a literal module path/],
  ["inline import of a server type", { ...SERVER, "lib/s.mts": 'export type Row = import("./server.mts").Secret;' }, /imports lib\/server.mts, which is not a shared module/],
  ["typeof import with a wrong extension", { ...TYPES, "app/core/b.ts": 'export type A = typeof import("./a.js");' }, /imports ".\/a.js", which is not a file/],
  ["a name that is not declared", { ...CORE, "app/pages/p.ts": "export default { id: missing };\n" }, /Cannot find name 'missing'/],
  ["a misspelled name", { ...CORE, "app/pages/p.ts": "const total = 1;\nexport default totl;\n" }, /Cannot find name 'totl'. Did you mean 'total'/],
  ["a shorthand property", { ...CORE, "app/pages/p.ts": "export default { a };\n" }, /shorthand property 'a'/],
  ["an exported name that does not exist", { ...CORE, "app/pages/p.ts": 'import { c } from "../core/a.ts";\nexport default c;\n' }, /no exported member 'c'/],
  ["a module that does not exist", { ...CORE, "app/pages/p.ts": 'import { a } from "../core/gone.ts";\nexport default a;\n' }, /imports "..\/core\/gone.ts", which is not a file/],
  ["a default import of a module without one", { ...CORE, "app/pages/p.ts": 'import a from "../core/a.ts";\nexport default a;\n' }, /has no default export/],
  ["one unused name in an import", { ...CORE, "app/pages/p.ts": 'import { a, b } from "../core/a.ts";\nexport default a;\n' }, /'b' is declared but its value is never read/],
  ["an import none of whose names is used", { ...CORE, "app/pages/p.ts": 'import { a, b } from "../core/a.ts";\nexport default 1;\n' }, /All imports in import declaration are unused/],
  ["a syntax error", { ...CORE, "app/pages/p.ts": "export default (;\n" }, /app\/pages\/p.ts:1:\d+: Expression expected/],
  ["a file that cannot be read", { ...CORE, "app/pages/p.ts": undefined }, /app\/pages\/p.ts: cannot be read/],
  ["core importing a component", { ...CORE, "app/components/c.ts": "export const C = {};\n", "app/core/b.ts": 'import { C } from "../components/c.ts";\nexport const b = C;\n' }, /a core module imports the component module app\/components\/c.ts/],
  ["a page importing a page", { ...CORE, "app/pages/q.ts": "export default {};\n", "app/pages/p.ts": 'import q from "./q.ts";\nexport default q;\n' }, /a page module imports the page module app\/pages\/q.ts/],
  ["a multi-line import against the layers", { ...CORE, "app/components/c.ts": "export const C = {};\n", "app/core/b.ts": 'import {\n  // the component\n  C,\n} from "../components/c.ts";\nexport const b = C;\n' }, /a core module imports the component module/],
  ["a re-export against the layers", { ...CORE, "app/pages/q.ts": "export default {};\n", "app/core/b.ts": 'export { default } from "../pages/q.ts";\n' }, /a core module imports the page module app\/pages\/q.ts/],
  ["importing workbench.ts", { ...CORE, "workbench.ts": "export const shell = 1;\n", "app/components/c.ts": 'import { shell } from "../../workbench.ts";\nexport const C = shell;\n' }, /imports workbench.ts/],
  ["an import cycle", { "app/core/a.ts": 'import { b } from "./b.ts";\nexport const a = () => b;\n', "app/core/b.ts": 'import { a } from "./a.ts";\nexport const b = () => a;\n' }, /import cycle: app\/core\/([ab]).ts -> app\/core\/(?!\1)[ab].ts -> app\/core\/\1.ts/],
  ["a type error in TypeScript", { ...TYPES, "app/pages/p.ts": 'import { a } from "../core/a.ts";\nexport default { id: a.toUpperCase() };\n' }, /Property 'toUpperCase' does not exist on type '1'/],
  ["an implicit any in TypeScript", { "app/core/b.ts": "export function f(value) {\n  return value;\n}\n" }, /Parameter 'value' implicitly has an 'any' type/],
  ["an enum", { "app/core/b.ts": "export enum Mode { List }\n" }, /not allowed when 'erasableSyntaxOnly' is enabled/],
  ["a type imported without import type", { ...TYPES, "app/core/b.ts": 'import { Row } from "./a.ts";\nexport const row: Row = { tag: "" };\n' }, /must be imported using a type-only import/],
  ["a .ts file imported as .js", { ...TYPES, "app/core/b.ts": 'import { a } from "./a.js";\nexport const b = a;\n' }, /imports ".\/a.js", which is not a file/],
  ["an import without its extension", { ...TYPES, "app/core/b.ts": 'import { a } from "./a";\nexport const b = a;\n' }, /imports ".\/a", which is not a file/],
  ["an import whose case differs", { ...TYPES, "app/core/b.ts": 'import { a } from "./A.ts";\nexport const b = a;\n' }, /imports ".\/A.ts", which is not a file/],
  ["a page importing a server module", { ...SERVER, "app/pages/p.ts": 'import { secret } from "../../lib/server.mts";\nexport default secret;\n' }, /imports lib\/server.mts, which is not a shared module/],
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
  ["a classic script with top-level await", { "first.ts": "await Promise.resolve();\n" }, /invalid classic script after compilation/],
  ["a classic script with import.meta", { "first.ts": "console.log(import.meta.url);\n" }, /invalid classic script after compilation/],
];
// The same, checked with the worker's options.
const WORKER_COUNTER_EXAMPLES: CounterExample[] = [
  ["the worker using the DOM", { "lib/w.mts": "export const title = document.title;\n" }, /Cannot find name 'document'/],
  ["geometry using the DOM", { "lib/g.mts": "export const body = () => document.body;\n" }, /Cannot find name 'document'/],
  ["the worker importing a browser module", { ...BROWSER_LIB, "lib/w.mts": 'import { b } from "./b.mts";\nexport const w = b;\n' }, /a worker module imports the browser module lib\/b.mts/],
  ["the worker importing app/", { ...TYPES, "lib/w.mts": 'import { a } from "../app/core/a.ts";\nexport const w = a;\n' }, /a worker module imports the core module app\/core\/a.ts/],
];
const WORKER_ACCEPTED: Example[] = [
  ["the worker importing geometry and posting with a transfer list", { ...GEOMETRY, "lib/w.mts": 'import { g } from "./g.mts";\nself.addEventListener("message", () => self.postMessage(new Uint8Array([g]).buffer, []));\n' }],
];
// The same, checked with the server's options.
const SERVER_COUNTER_EXAMPLES: CounterExample[] = [
  ["a server module suppressing type checks", { "lib/server.mts": "// @ts-nocheck\nexport const count: number = 'one';" }, /type suppression/],
  ["an unchecked parameter type in a shared model", { "lib/s.mts": "export const normalize = (raw: any) => raw;" }, /explicit any/],
  ["the server importing a type test", {
    "scripts/type-tests/server/check.mts": "export const test = 0;",
    "lib/server.mts": 'export { test } from "../scripts/type-tests/server/check.mts";',
  }, /a server module imports the serverTest module/],
  ["a server module using the DOM", { "lib/server.mts": "export const title = document.title;\n" }, /Cannot find name 'document'/],
  ["a server module importing app/", { ...TYPES, "lib/server.mts": 'import { a } from "../app/core/a.ts";\nexport const b = a;\n' }, /a server module imports the core module app\/core\/a.ts/],
  ["a name that is not declared in a server module", { "lib/server.mts": "export const name = missing;\n" }, /Cannot find name 'missing'/],
  ["a server module importing a module that does not exist", { "lib/server.mts": 'import gone from "./gone.js";\nexport const b = gone;\n' }, /imports ".\/gone.js", which is not a file/],
  ["a server module importing a browser module", { ...BROWSER_LIB, "lib/server.mts": 'import { b } from "./b.mts";\nexport const s = b;\n' }, /a server module imports the browser module lib\/b.mts/],
];
const SERVER_ACCEPTED: Example[] = [
  ["a server type test using the real server module", {
    ...SERVER,
    "scripts/type-tests/server/check.mts": 'export type { Secret } from "../../../lib/server.mts";',
  }],
  ["a server importing node:, another server module and a shared type", {
    "lib/s.mts": "export interface Row { tag: string }\n",
    "lib/c.mts": "export const count = 1;\n",
    "lib/server.mts": 'import path from "node:path";\nimport { count } from "./c.mts";\nimport type { Row } from "./s.mts";\nexport const row: Row = { tag: path.sep + count };\n',
  }],
];
// Valid calls and dependencies that must not be rejected.
const ACCEPTED: Example[] = [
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
    "workbench.ts": 'import { load } from "./app/workspace/w.ts"; export const config = { load, workerUrl: "lib/w.mjs" };',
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

function checkCounterExamples(options: ts.CompilerOptions, counterExamples: CounterExample[], accepted: Example[]) {
  const failures: string[] = [];
  const root = path.join(ROOT_DIR, ".counter-examples");
  const run = (files: Fixture) => checkTypes({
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
function existsExactly(file: string) {
  let entry = ROOT_DIR;
  for (const segment of file.split("/")) {
    if (!fs.statSync(entry).isDirectory() || !fs.readdirSync(entry).includes(segment)) return false;
    entry = path.join(entry, segment);
  }
  return fs.statSync(entry).isFile();
}

// tsc checks these projects separately. Enforce the same source rules here,
// inspecting actual comments so strings containing negative examples are safe.
function checkDevelopmentSource(file: string, source: string) {
  const problems: string[] = [];
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const directives = source.includes("@ts-") || source.includes("@vue-");
  function checkPath(specifier: ts.Node | undefined) {
    if (!specifier || !ts.isStringLiteralLike(specifier) || !specifier.text.startsWith(".")) return;
    const target = path.posix.join(path.posix.dirname(file), specifier.text);
    if (!existsExactly(target)) problems.push(`${file}: check extension and case of ${specifier.text}`);
  }
  function visit(node: ts.Node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) problems.push(`${file}: explicit any in development code`);
    if (directives) {
      for (const { pos, end } of ts.getLeadingCommentRanges(source, node.pos) ?? []) {
        checkSuppression(file, source.slice(pos, end), problems);
      }
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      checkPath(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      checkPath(node.argument.literal);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      checkPath(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return problems;
}

const browser = readConfig(BROWSER_CONFIG);
const worker = readConfig(WORKER_CONFIG);
const server = readConfig(SERVER_CONFIG);
const production = { browser, worker, server };
const tools = readConfig(TOOLS_CONFIG);
const e2e = readConfig(E2E_CONFIG);
const layers = readLayers(production);
const ui = viewProject();
const coverageCases: [string, RegExp][] = [
  ["app/pages/unchecked.js", /app modules must use TypeScript/],
  ["lib/helper.js", /lib modules must use TypeScript/],
  ["ui/Excluded.vue", /missing TypeScript or SFC root/],
  ["forgotten.ts", /not listed or included/],
  ["scripts/nested/types.d.ts", /not listed or included/],
  ["lib/w.mts", /not listed or included/],
  ["first.ts", /missing from tsconfig.browser/],
  ["scripts/example.mts", /missing from tsconfig.tools/],
  ["vite.config.mts", /missing from tsconfig.tools/],
  ["playwright.config.ts", /missing TypeScript root in tsconfig.e2e/],
  ["e2e/support/helper.ts", /missing TypeScript root in tsconfig.e2e/],
  ["e2e/nested/example.spec.ts", /missing TypeScript root in tsconfig.e2e/],
  ["scripts/nested/tool.cjs", /use TypeScript/],
  ["e2e/example.spec.js", /use TypeScript/],
  ["external/nested/helper.mjs", /use TypeScript/],
  ["scripts/nested/tool.min.js", /use TypeScript/],
  ["e2e/shared.ts", /duplicate tools and Playwright roots/],
  ["scripts/type-tests/tools/case.mts", /must not be production roots/],
];
const empty = { files: [] };
const toolTest = "scripts/type-tests/tools/case.mts";
const missing = checkCoverage(coverageCases.map(([file]) => file), {
  browser: empty, worker: empty, server: { files: ["first.ts", "vite.config.mts", "scripts/example.mts", toolTest] },
}, ["first.ts"], [], { tools: { files: [toolTest, "e2e/shared.ts"] }, e2e: { files: ["e2e/shared.ts"] } });
const developmentCases: [string, string, RegExp | null][] = [
  ["e2e/example.spec.ts", "const value: any = 0;", /explicit any/],
  ["scripts/example.mts", "// @ts-nocheck\nexport const value = 0;", /type suppression/],
  ["e2e/example.spec.ts", 'import "./support/app";', /extension and case/],
  ["e2e/example.spec.ts", 'type API = typeof import("./support/App.ts");', /extension and case/],
  ["scripts/example.mts", 'const run = () => import("./demo.js");', /extension and case/],
  ["e2e/example.spec.ts", 'import "./support/app.ts";', null],
  ["scripts/example.mts", 'const example = "// @ts-ignore";', null],
];
const selfCheck = [
  ...developmentCases.flatMap(([file, source, expected]) => {
    const errors = checkDevelopmentSource(file, source);
    const passed = expected ? errors.some(error => expected.test(error)) : !errors.length;
    return passed ? [] : [`unexpected source check for ${file}: ${source}`];
  }),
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
const readFile = (file: string) => {
  try {
    return fs.readFileSync(path.join(ROOT_DIR, file), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
};
const coverage = checkCoverage(sourceFiles(), production, ["workbench.ts", "ui/main.ts", ...layers.classic, ...layers.helper], ui, { tools, e2e });
const development = [...tools.files, ...e2e.files].flatMap(file =>
  checkDevelopmentSource(file, fs.readFileSync(path.join(ROOT_DIR, file), "utf8")));
const problems = [...coverage, ...development, ...[browser, worker, server].flatMap(({ options, files }) => checkTypes({
  root: ROOT_DIR, files, readFile, exists: existsExactly, layers, options, ui: files === browser.files ? ui : [],
}))];
if (problems.length) {
  console.error([...new Set(problems)].join("\n"));
  console.error(`\n${new Set(problems).size} type check problem(s).`);
  process.exit(1);
}
const modules = ({ files }: Roots) => files.filter(file => !file.endsWith(".d.ts")).length;
const cases = [coverageCases, developmentCases, COUNTER_EXAMPLES, ACCEPTED, WORKER_COUNTER_EXAMPLES, WORKER_ACCEPTED, SERVER_COUNTER_EXAMPLES, SERVER_ACCEPTED]
  .reduce((total, list) => total + list.length, 0);
console.log(`Type checks passed (${modules(browser)} browser, ${ui.length} Vue project files, ${modules(worker)} worker, `
  + `${modules(server)} server modules, ${modules(tools)} tools, ${modules(e2e)} Playwright files, ${cases} cases).`);
