#!/usr/bin/env node
// Names and imports of the front-end modules (docs/APP_SHELL_SPEC.md 5.7), checked with the
// TypeScript compiler (a dev dependency; npm run check:names). Every app/ file and app.js is read as
// a module, so a name another file declares is only in scope when it is imported. It fails on:
//   - a name that is not declared or imported, also in a shorthand property ({ name });
//   - an import of a module or an exported name that does not exist;
//   - an imported name that is never used;
//   - a syntax error, a compiler option error or a file that cannot be read;
//   - an import against the layers (core imports core; components import core and components;
//     pages import core and components; nothing imports app.js), and any import cycle.
// Other type errors are ignored. Names that lib/ classic scripts leave on the global object are
// declared in scripts/check-names-globals.d.ts. Before the real files, the check runs on a set of
// counter-examples kept in this file and fails unless it reports each one.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ts = createRequire(import.meta.url)("typescript");
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GLOBALS = "scripts/check-names-globals.d.ts";

const OPTIONS = {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  noUnusedLocals: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  types: [],
};

// Diagnostic codes that are failures wherever they appear.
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
// Unused names are failures only inside an import declaration.
const UNUSED = new Set([
  6133, // 'x' is declared but its value is never read.
  6192, // All imports in import declaration are unused.
]);

function layerOf(file) {
  if (file === "app.js") return "shell";
  const [, layer] = file.split("/");
  return { core: "core", components: "component", pages: "page" }[layer] || "outside";
}

const ALLOWED = {
  core: new Set(["core"]),
  component: new Set(["core", "component"]),
  page: new Set(["core", "component"]),
  shell: new Set(["core", "component", "page"]),
};

// files: paths relative to root. readFile(relative) returns the text or undefined.
export function checkNames(root, files, readFile) {
  const problems = [];
  const relative = (fileName) => path.relative(root, fileName).split(path.sep).join("/");
  const absolute = (file) => path.join(root, file);
  const host = ts.createCompilerHost(OPTIONS);
  const ownFiles = new Set(files.map((file) => path.normalize(absolute(file))));
  const isOwn = (fileName) => ownFiles.has(path.normalize(fileName));
  const read = host.readFile;
  host.readFile = (fileName) => (isOwn(fileName) ? readFile(relative(fileName)) : read(fileName));
  host.fileExists = ((exists) => (fileName) => (isOwn(fileName) ? readFile(relative(fileName)) !== undefined : exists(fileName)))(host.fileExists);
  // Module resolution asks whether a folder exists before it looks for a file in it.
  const ownDirs = new Set([...ownFiles].flatMap((fileName) => {
    const dirs = [];
    for (let dir = path.dirname(fileName); dir.length >= root.length; dir = path.dirname(dir)) dirs.push(dir);
    return dirs;
  }));
  host.directoryExists = ((exists) => (dir) => ownDirs.has(path.normalize(dir)) || (exists ? exists(dir) : fs.existsSync(dir)))(host.directoryExists);

  for (const file of files) {
    if (readFile(file) === undefined) problems.push(`${file}: cannot be read`);
  }
  const program = ts.createProgram(files.map(absolute), OPTIONS, host);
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
    const imports = sourceFile.statements.filter((statement) => ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement));
    const inImport = (position) => imports.some((statement) => ts.isImportDeclaration(statement) && position >= statement.getStart(sourceFile) && position < statement.end);
    for (const diagnostic of program.getSemanticDiagnostics(sourceFile)) {
      if (MISSING_NAME.has(diagnostic.code) || MISSING_IMPORT.has(diagnostic.code) || (UNUSED.has(diagnostic.code) && inImport(diagnostic.start))) {
        report(diagnostic);
      }
    }

    // Dependencies come from the import and re-export declarations the compiler parsed.
    const targets = [];
    for (const statement of imports) {
      if (!statement.moduleSpecifier) continue;
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith(".")) {
        problems.push(`${file}: imports "${specifier}"; modules import each other by relative path`);
        continue;
      }
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      targets.push(target);
      const from = layerOf(file);
      const to = layerOf(target);
      if (target === "app.js") {
        problems.push(`${file}: imports app.js; the shell passes what others need through init(shell)`);
      } else if (!ALLOWED[from]?.has(to)) {
        problems.push(`${file}: a ${from} module imports the ${to} module ${target}`);
      }
    }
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

// Each counter-example is a few files and the problem the check must report for it.
const CORE = { "app/core/a.js": "export const a = 1;\nexport const b = 2;\n" };
const COUNTER_EXAMPLES = [
  ["a name that is not declared", { ...CORE, "app/pages/p.js": "export default { id: missing };\n" }, /Cannot find name 'missing'/],
  ["a misspelled name", { ...CORE, "app/pages/p.js": "const total = 1;\nexport default totl;\n" }, /Cannot find name 'totl'. Did you mean 'total'/],
  ["a shorthand property", { ...CORE, "app/pages/p.js": "export default { a };\n" }, /shorthand property 'a'/],
  ["an exported name that does not exist", { ...CORE, "app/pages/p.js": 'import { c } from "../core/a.js";\nexport default c;\n' }, /no exported member 'c'/],
  ["a module that does not exist", { ...CORE, "app/pages/p.js": 'import { a } from "../core/gone.js";\nexport default a;\n' }, /Cannot find module '..\/core\/gone.js'/],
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
];
// Only a type error: the check leaves it alone.
const TYPE_ERROR_ONLY = { ...CORE, "app/pages/p.js": 'import { a } from "../core/a.js";\nexport default a.toUpperCase();\n' };

function checkCounterExamples() {
  const failures = [];
  const root = path.join(ROOT_DIR, ".counter-examples");
  const run = (files) => checkNames(root, Object.keys(files), (file) => files[file]);
  for (const [name, files, expected] of COUNTER_EXAMPLES) {
    const problems = run(files);
    if (!problems.some((problem) => expected.test(problem))) {
      failures.push(`counter-example "${name}" was not reported as ${expected}; got: ${problems.join(" | ") || "nothing"}`);
    }
  }
  const typeProblems = run(TYPE_ERROR_ONLY);
  if (typeProblems.length) {
    failures.push(`a type error alone was reported: ${typeProblems.join(" | ")}`);
  }
  return failures;
}

function appFiles(dir) {
  return fs.readdirSync(path.join(ROOT_DIR, dir), { withFileTypes: true }).flatMap((item) => {
    const file = `${dir}/${item.name}`;
    if (item.isDirectory()) return appFiles(file);
    return file.endsWith(".js") ? [file] : [];
  });
}

const selfCheck = checkCounterExamples();
if (selfCheck.length) {
  console.error(["The name check does not report its counter-examples:", ...selfCheck].join("\n  "));
  process.exit(1);
}
const files = ["app.js", ...appFiles("app"), GLOBALS];
const problems = checkNames(ROOT_DIR, files, (file) => {
  try {
    return fs.readFileSync(path.join(ROOT_DIR, file), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
});
if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} name check problem(s).`);
  process.exit(1);
}
console.log(`Name checks passed (${files.length - 1} modules, ${COUNTER_EXAMPLES.length + 1} counter-examples).`);
