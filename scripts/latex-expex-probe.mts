#!/usr/bin/env node
// Compiles the ExPex that "Copy ExPex" produces with pdflatex, so the output
// is checked against real ExPex rather than against expected strings. Not
// part of check-all, because it needs a TeX installation with ExPex.
//
// pdflatex is taken from PATH. On Windows without it, the probe runs pdflatex
// inside WSL. Set CONLEXICON_PDFLATEX to a command to use another one.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { glossGroupToExpex, glossToExpex } from "../lib/gloss-model.mts";

const SAMPLES = [
  String.raw`\a wapm -a // \b see \textsc{acc} // \ft 'saw them'`,
  [
    String.raw`\ex[everygla=]<old> \begingl[glstyle=wrap]`,
    "Before the levels",
    String.raw`\lingset{everyglb=}`,
    String.raw`\gla + a @ b \nogloss{c} d //`,
    String.raw`\glb A B D //`,
    String.raw`\c x y z //`,
    String.raw`\glft t// \endgl \xe`,
    "% kept comment",
  ].join("\n"),
  String.raw`\gla 50% a_b #1 x^2 ~ R&D \% $x_i$ \"o //kat// {out to throw} {} //` + "\n"
    + String.raw`\glb p q r s t u v w x y z //` + "\n"
    + String.raw`\glft costs $5 and \textbf{bold \textit{both}} \textnormal{plain}`,
  "Plain text with 100% & a_b\nand a second line",
];

function pdflatexCommand() {
  if (process.env.CONLEXICON_PDFLATEX) {
    return { command: process.env.CONLEXICON_PDFLATEX, args: [], toPath: (file: string) => file };
  }
  const probe = spawnSync("pdflatex", ["--version"], { encoding: "utf8" });
  if (!probe.error) {
    return { command: "pdflatex", args: [], toPath: (file: string) => file };
  }
  if (process.platform === "win32") {
    return {
      command: "wsl.exe",
      args: ["-e", "pdflatex"],
      toPath: (file: string) => file.replace(/^([A-Za-z]):/, (_, drive: string) => `/mnt/${drive.toLowerCase()}`).replaceAll("\\", "/"),
    };
  }
  throw new Error("pdflatex was not found; install TeX with ExPex or set CONLEXICON_PDFLATEX.");
}

const examples = SAMPLES.map((content, index) => {
  const result = glossToExpex(content, `probe-${index + 1}`);
  assert.equal(result?.verbatim, false, `Sample ${index + 1} should not need verbatim copying.`);
  return result.text;
});
// A group copy: an item the reader could not place is commented out, here
// with an unbalanced brace and a stray // that would break the examples after
// it if they reached TeX; the empty item is skipped.
const group = glossGroupToExpex([
  { id: "group-1", content: SAMPLES[0] },
  { id: "group-2", content: [String.raw`\gla a b //`, String.raw`stray } 50% //`, String.raw`\glb A B`].join("\n") },
  { id: "group-3", content: "% only a comment" },
  { id: "group 4", content: SAMPLES[3] },
]);
assert.deepEqual([group.count, group.verbatimCount, group.emptyCount], [3, 1, 1]);
examples.push(group.text);
const source = [
  String.raw`\documentclass{article}`,
  String.raw`\usepackage[T1]{fontenc}`,
  String.raw`\usepackage{expex}`,
  String.raw`\begin{document}`,
  examples.join("\n\n"),
  String.raw`\end{document}`,
  "",
].join("\n");

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "conlexicon-expex-"));
fs.writeFileSync(path.join(directory, "expex-probe.tex"), source);
const { command, args, toPath } = pdflatexCommand();
const run = spawnSync(command, [
  ...args,
  "-interaction=nonstopmode",
  "-halt-on-error",
  `-output-directory=${toPath(directory)}`,
  toPath(path.join(directory, "expex-probe.tex")),
], { encoding: "utf8" });
if (run.error || run.status !== 0 || !fs.existsSync(path.join(directory, "expex-probe.pdf"))) {
  console.error(source);
  console.error(String(run.stdout || "").replaceAll("\0", "").split("\n").filter((line) => line.startsWith("!") || /^l\.\d+/.test(line)).join("\n"));
  throw new Error(`pdflatex failed (${run.error?.message || `exit ${run.status}`}); files kept in ${directory}`);
}
fs.rmSync(directory, { recursive: true, force: true });
console.log(`ExPex probe compiled ${examples.length} examples with pdflatex.`);
