#!/usr/bin/env node
// Compare committed trees. Line counts include comments and blank lines.
// DOM metrics count syntax sites, not runtime calls, listeners or effort.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";

function group(file: string) {
  if (file.endsWith(".tsbuildinfo")) return "trackedCaches";
  if (file.startsWith("assets/") || file.startsWith("lib/vendor/")) return "assetsAndVendor";
  if (file.endsWith(".md")) return "docs";
  if (file.endsWith(".css")) return "styles";
  if (file.endsWith(".json") || file.startsWith(".git") || /^(vite|playwright)\.config\./.test(file)) return "config";
  if (file.startsWith("e2e/")) return "browserTests";
  if (/^scripts\/(check-|type-tests\/|.*-contract\.|root-groups-reference\.)/.test(file)) return "otherChecks";
  if (file.startsWith("scripts/")) return "tools";
  if (/^(app\/|ui\/|app\.js$|workbench\.ts$|index\.html$|boot\.ts$)/.test(file)) return "application";
  if (/^lib\/(entry-sort-control|entry-toolbar-menus|list-navigator|layered-acrylic|liquid-glass-)/.test(file)) return "engines";
  if (file.startsWith("lib/") || file === "server.js") return "sharedAndServer";
  if (file.endsWith(".html") || file.endsWith(".ts")) return "diagnostics";
  throw new Error("Unclassified tracked file " + file);
}

function inspect(file: string, text: string, sites: Record<string, number>) {
  if (file.endsWith(".html")) return;
  if (file.endsWith(".vue")) {
    const { descriptor, errors } = parse(text, { filename: file });
    assert.deepEqual(errors, []);
    text = [descriptor.script, descriptor.scriptSetup].map(s => s?.content).join("\n");
    sites.sfc++;
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const key = node.expression.name.text;
      if (["addEventListener", "insertAdjacentHTML", "replaceChildren", "createElement", "createElementNS"].includes(key)) sites[key]++;
    }
    if (ts.isBinaryExpression(node) && ts.isPropertyAccessExpression(node.left)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ["innerHTML", "outerHTML"].includes(node.left.name.text)) sites.htmlAssignments++;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS));
}

function git(args: string[], input?: string) {
  return execFileSync("git", args, { input, maxBuffer: 64 * 1024 * 1024 });
}
function measure(revision: string) {
  const sha = git(["rev-parse", "--verify", "--end-of-options", revision + "^{commit}"]).toString().trim();
  const files = git(["ls-tree", "-r", "-z", "-l", sha]).toString().split("\0").filter(Boolean).map(row => {
    const match = row.match(/^\d+ blob (\w+)\s+(\d+)\t(.+)$/);
    assert.ok(match, row);
    const [, id, bytes, file] = match;
    return { file, id, bytes: Number(bytes), category: group(file) };
  });
  const textual = files.filter(({ category }) => !["assetsAndVendor", "trackedCaches"].includes(category));
  const content = git(["cat-file", "--batch"], textual.map(f => f.id + "\n").join(""));
  let cursor = 0;
  const groups: Record<string, { files: number; bytes: number; lines?: number }> = {};
  const sites = { sfc: 0, addEventListener: 0, replaceChildren: 0, createElement: 0, createElementNS: 0, insertAdjacentHTML: 0, htmlAssignments: 0 };
  for (const { file, id, category, bytes } of files) {
    const stats = groups[category] ??= { files: 0, bytes: 0 };
    stats.files++;
    stats.bytes += bytes;
    if (category === "assetsAndVendor" || category === "trackedCaches") continue;
    const start = content.indexOf(10, cursor) + 1;
    assert.equal(content.toString("utf8", cursor, start), id + " blob " + bytes + "\n");
    const text = content.toString("utf8", start, start + bytes);
    cursor = start + bytes + 1;
    stats.lines = (stats.lines ?? 0) + (text.match(/\n/g)?.length ?? 0) + Number(bytes > 0 && !text.endsWith("\n"));
    if (category === "application" || category === "engines") inspect(file, text, sites);
  }
  assert.equal(cursor, content.length);
  return { sha, groups, sites };
}

const [, , base = "5d49d83d623735b76a49775bd945eefed68ebaae", candidate = "HEAD"] = process.argv;
console.log(JSON.stringify({ base: measure(base), vue: measure(candidate) }, null, 2));
