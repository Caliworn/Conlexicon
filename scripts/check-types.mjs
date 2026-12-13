#!/usr/bin/env node
// Types, names and imports of the front-end and server modules (docs/APP_SHELL_SPEC.md 5.7), checked
// with the TypeScript compiler (a dev dependency; npm run check:types). There is one program for
// each environment, its options and files from tsconfig.browser.json or tsconfig.server.json, with
// checkJs turned on: without it the compiler reports nothing for a JavaScript file. The shared
// modules are in both. It fails on:
//   - any diagnostic in a TypeScript file (.ts, .mts, .d.ts), all of them strict;
//   - in a JavaScript file, a name that is not declared or imported, also in a shorthand property
//     ({ name }); an import of a module or an exported name that does not exist; an imported name
//     that is never used. Other type errors in JavaScript are ignored;
//   - a syntax error, a compiler option error or a file that cannot be read;
//   - an import or re-export whose path, joined to its file's folder, is not exactly a file on disk,
//     extension and case included: the browser loads that path as written. Only the server may
//     import node: built-ins; CommonJS require() is left to Node's rules;
//   - an import against the layers, type-only imports included: core imports core; components
//     import core and components; pages import core and components; nothing imports app.js; all of
//     them may import the shared modules, the lib/*.mts files the config lists, which import only
//     each other. A lib/*.mts file the config does not list belongs to the server, as do server.js
//     and the lib/*.js files; server modules import each other and the shared modules;
//   - an initialization cycle among static imports and re-exports that survive stripping.
// Names that lib/ classic scripts leave on the global object are declared in
// scripts/browser-globals.d.ts. Before the real files, the check runs on a set of counter-examples
// kept in this file and fails unless it reports each one.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ts = createRequire(import.meta.url)("typescript");
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BROWSER_CONFIG = "tsconfig.browser.json";
const SERVER_CONFIG = "tsconfig.server.json";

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

const isTypeScript = (file) => /\.(?:ts|mts)$/.test(file);

// The declaration files of the compiler and of Node, parsed once for all the programs: each case is
// a program of its own, and lib.dom.d.ts alone takes a large part of a second to parse.
const librarySources = new Map();

const ALLOWED = {
  core: new Set(["core", "shared"]),
  component: new Set(["core", "component", "shared"]),
  page: new Set(["core", "component", "shared"]),
  shell: new Set(["core", "component", "page", "shared"]),
  shared: new Set(["shared"]),
  server: new Set(["server", "shared"]),
};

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

// The shared modules: the lib/*.mts files tsconfig.browser.json lists by name.
function readShared() {
  const listed = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, BROWSER_CONFIG), "utf8")).files;
  return new Set(listed.filter((file) => /^lib\/[^/]+\.mts$/.test(file)));
}

// files: paths relative to root. readFile(relative) returns the text or undefined, exists(relative)
// whether a file has exactly that path. shared: the shared lib/*.mts paths.
export function checkTypes({ root, files, readFile, exists, shared, options }) {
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
    if (file === "app.js") return "shell";
    if (shared.has(file)) return "shared";
    if (file === "server.js" || /^lib\/[^/]+\.m?[jt]s$/.test(file)) return "server";
    const [top, layer] = file.split("/");
    return (top === "app" && { core: "core", components: "component", pages: "page" }[layer]) || "outside";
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
  for (const sourceFile of program.getSourceFiles().filter((source) => isOwn(source.fileName))) {
    const file = relative(sourceFile.fileName);
    program.getSyntacticDiagnostics(sourceFile).forEach(report);
    const imports = sourceFile.statements.filter(ts.isImportDeclaration);
    const inImport = (position) => imports.some((statement) => position >= statement.getStart(sourceFile) && position < statement.end);
    for (const diagnostic of program.getSemanticDiagnostics(sourceFile)) {
      if (isTypeScript(file) || MISSING_NAME.has(diagnostic.code) || MISSING_IMPORT.has(diagnostic.code) || (UNUSED.has(diagnostic.code) && inImport(diagnostic.start))) {
        report(diagnostic);
      }
    }

    // All module references follow the same path and layer rules. Only static runtime
    // dependencies determine the order in which the modules initialize.
    const targets = [];
    function checkReference(literal, eager) {
      if (!literal || !ts.isStringLiteralLike(literal)) {
        problems.push(`${file}: import() requires a literal module path so its layer can be checked`);
        return;
      }
      const specifier = literal.text;
      if (specifier.startsWith("node:") && layerOf(file) === "server") return;
      if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
        problems.push(`${file}: imports "${specifier}"; modules import each other by relative path`);
        return;
      }
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      if (target.startsWith("../") || !exists(target)) {
        problems.push(`${file}: imports "${specifier}", which is not a file; the path must name it exactly, extension and case included`);
        return;
      }
      // The ambient Window declaration reads the type of the classic tag model.
      if (file === "scripts/browser-globals.d.ts" && target === "lib/tag-model.js") return;
      if (eager) targets.push(target);
      const from = layerOf(file);
      const to = layerOf(target);
      if (target === "app.js") {
        problems.push(`${file}: imports app.js; the shell passes what others need through init(shell)`);
      } else if (to === "server" && from !== "server") {
        problems.push(`${file}: imports ${target}, which is not a shared module (${BROWSER_CONFIG} lists them)`);
      } else if (!ALLOWED[from]?.has(to)) {
        problems.push(`${file}: a ${from} module imports the ${to} module ${target}`);
      }
    }
    function visitReference(node) {
      if (ts.isImportDeclaration(node)) {
        checkReference(node.moduleSpecifier, !node.importClause?.isTypeOnly);
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        checkReference(node.moduleSpecifier, !node.isTypeOnly);
      } else if (ts.isImportTypeNode(node)) {
        checkReference(node.argument.literal, false);
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        checkReference(node.arguments[0], false);
      }
      ts.forEachChild(node, visitReference);
    }
    visitReference(sourceFile);
    graph.set(file, targets);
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

// Each counter-example is a few files and the problem the check must report for it. lib/s.mts is a
// shared module in all of them, lib/server.mts a server one.
const CORE = { "app/core/a.js": "export const a = 1;\nexport const b = 2;\n" };
const TYPES = { "app/core/a.ts": "export interface Row { tag: string }\nexport const a = 1;\n" };
const SERVER = { "lib/server.mts": "export interface Secret { key: string }\nexport const secret = 1;\n" };
const CACHE = { "lib/s.mts": fs.readFileSync(path.join(ROOT_DIR, "lib/query-page-cache.mts"), "utf8") };
const COUNTER_EXAMPLES = [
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
  ["importing app.js", { ...CORE, "app.js": "export const shell = 1;\n", "app/components/c.js": 'import { shell } from "../../app.js";\nexport const C = shell;\n' }, /imports app.js/],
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
];
// The same, checked with the server's options.
const SERVER_COUNTER_EXAMPLES = [
  ["a server module using the DOM", { "lib/server.mts": "export const title = document.title;\n" }, /Cannot find name 'document'/],
  ["a server module importing app/", { ...TYPES, "lib/server.mts": 'import { a } from "../app/core/a.ts";\nexport const b = a;\n' }, /a server module imports the core module app\/core\/a.ts/],
  ["a name that is not declared in server JavaScript", { "server.js": "module.exports = missing;\n" }, /Cannot find name 'missing'/],
  ["a server module importing a module that does not exist", { "lib/server.mts": 'import gone from "./gone.js";\nexport const b = gone;\n' }, /imports ".\/gone.js", which is not a file/],
];
const SERVER_ACCEPTED = [
  ["a server module importing node:, CommonJS and a shared module", {
    "lib/s.mts": "export interface Row { tag: string }\n",
    "lib/c.js": "module.exports = { count: 1 };\n",
    "lib/server.mts": 'import path from "node:path";\nimport c from "./c.js";\nimport type { Row } from "./s.mts";\nexport const row: Row = { tag: path.sep + c.count };\n',
  }],
];
// Valid calls and dependencies that must not be rejected.
const ACCEPTED = [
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
];

function checkCounterExamples(options, counterExamples, accepted) {
  const failures = [];
  const root = path.join(ROOT_DIR, ".counter-examples");
  const run = (files) => checkTypes({
    root,
    files: Object.keys(files),
    readFile: (file) => files[file],
    exists: (file) => files[file] !== undefined,
    shared: new Set(["lib/s.mts"]),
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

const shared = readShared();
const browser = readConfig(BROWSER_CONFIG);
const server = readConfig(SERVER_CONFIG);
const selfCheck = [
  ...checkCounterExamples(browser.options, COUNTER_EXAMPLES, ACCEPTED),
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
const problems = [browser, server].flatMap(({ options, files }) => checkTypes({
  root: ROOT_DIR, files, readFile, exists: existsExactly, shared, options,
}));
if (problems.length) {
  console.error([...new Set(problems)].join("\n"));
  console.error(`\n${new Set(problems).size} type check problem(s).`);
  process.exit(1);
}
const modules = ({ files }) => files.filter((file) => !file.endsWith(".d.ts")).length;
const cases = COUNTER_EXAMPLES.length + ACCEPTED.length + SERVER_COUNTER_EXAMPLES.length + SERVER_ACCEPTED.length;
console.log(`Type checks passed (${modules(browser)} browser and ${modules(server)} server modules, ${cases} cases).`);
