import { required } from "./test-assertions.mts";
import assert from "node:assert/strict";
import {
  type ParsedGloss, type GlossPieceKey,
  glossBraceEdit,
  glossGroupToExpex,
  glossInlinePlainText,
  glossSearchText,
  glossSourceStart,
  glossToExpex,
  normalizeGlossLineBreaks,
  parseGloss,
  parseGlossInline,
  toggleGlossInlineMark,
  tokenizeGlossLevel,
} from "../lib/gloss-model.mts";

const lines = (...values: string[]) => values.join("\n");

function assertGloss(source: string, expected: Partial<ParsedGloss["gloss"]>) {
  const parsed = parseGloss(source);
  assert.equal(parsed.kind, "gloss", source);
  assert.deepEqual(parsed.issues, [], source);
  assert.deepEqual(parsed.gloss, {
    preamble: "",
    gla: [],
    glaLayout: { breaks: [], joins: [], nogloss: [] },
    glb: [],
    glc: [],
    ft: "",
    ...expected,
  }, source);
  return parsed;
}

// The preview and read-only examples consume the same layout. Lower rows
// skip literal punctuation without losing their respective source indices.
import { GlossView } from "../app/components/gloss-view.ts";
{
  const { rows, lines: groups } = GlossView.align(parseGloss(lines(
    String.raw`\gla one @ two \nogloss{[} + three`,
    String.raw`\glb A B C D`,
    String.raw`\glc a b`,
  )).gloss);
  assert.deepEqual(rows.map(row => row.key), ["gla", "glb", "glc"]);
  assert.deepEqual(groups.map(line => line.map(cluster => cluster.length)), [[2, 1], [1, 1]]);
  assert.deepEqual(groups.flat(2).map(({ cells }) => cells.map(cell => cell && [cell.value, cell.index])), [
    [["one", 0], ["A", 0], ["a", 0]],
    [["two", 1], ["B", 1], ["b", 1]],
    [["[", 2], null, null],
    [["three", 3], ["C", 2], null],
    [null, ["D", 3], null],
  ]);
  const lower = GlossView.align(parseGloss(lines(String.raw`\glb A B`, String.raw`\glc x`)).gloss);
  assert.deepEqual(lower.lines.flat(2).map(column => column.cells.map(cell => cell?.value)), [["A", "x"], ["B", undefined]]);
}

function issueCodes(source: string) {
  return parseGloss(source).issues.map((issue) => issue.code);
}

// Levels, aliases and the ExPex wrappers.
assertGloss(lines(String.raw`\gla a b`, String.raw`\glb A B`, String.raw`\glc x y`, String.raw`\ft test`), {
  gla: ["a", "b"],
  glb: ["A", "B"],
  glc: ["x", "y"],
  ft: "test",
});
assertGloss(lines(String.raw`\a a b`, String.raw`\b A B`, String.raw`\c x y`, String.raw`\glft test`), {
  gla: ["a", "b"],
  glb: ["A", "B"],
  glc: ["x", "y"],
  ft: "test",
});
assertGloss(lines(
  String.raw`\ex[everygla=]<tag>`,
  String.raw`\begingl[glstyle=wrap]`,
  String.raw`\gla x y //`,
  String.raw`\glb X Y //`,
  String.raw`\glft t//`,
  String.raw`\endgl`,
  String.raw`\xe`,
), { gla: ["x", "y"], glb: ["X", "Y"], ft: "t" });
assertGloss(lines(String.raw`\ex \begingl \gla x //`, String.raw`\glft t// \endgl \xe`), { gla: ["x"], ft: "t" });

// A // ends a level only at the end of the line or before the next marker.
assertGloss(String.raw`\a wapm -a // \b see \textsc{acc} // \ft saw them`, {
  gla: ["wapm", "-a"],
  glb: ["see", String.raw`\textsc{acc}`],
  ft: "saw them",
});
assertGloss(String.raw`\ft the form //kat// is old`, { ft: "the form //kat// is old" });
assertGloss(String.raw`\ft the form //kat//`, { ft: "the form //kat" });
assertGloss(String.raw`\ft the form {//kat//}`, { ft: "the form {//kat//}" });

// Levels run across lines up to the next marker or //, as in ExPex, and full
// markers also split a line without //.
assertGloss(String.raw`\gla vento-n sur \glb wind north \ft The wind.`, {
  gla: ["vento-n", "sur"],
  glb: ["wind", "north"],
  ft: "The wind.",
});
assertGloss(lines(
  String.raw`\gla Mary ist sicher, dass`,
  "es den Hans //",
  String.raw`\glb Mary is sure that`,
  "it the Hans //",
  String.raw`\glft Mary is sure`,
  "that it would not annoy John. //",
), {
  gla: ["Mary", "ist", "sicher,", "dass", "es", "den", "Hans"],
  glb: ["Mary", "is", "sure", "that", "it", "the", "Hans"],
  ft: "Mary is sure that it would not annoy John.",
});
assertGloss(lines(String.raw`\gla a b`, "c d", String.raw`\ft x`), { gla: ["a", "b", "c", "d"], ft: "x" });
// One-letter aliases only start a level at a line start or after //, since
// \b o and \c c are LaTeX accents.
assertGloss(String.raw`\gla fa\c c \b o`, { gla: [String.raw`fa\c`, "c", String.raw`\b`, "o"] });

// Text before the first level is the preamble, like \glpreamble.
assertGloss(lines("Mary ist sicher.", String.raw`\gla Mary ist sicher.`), {
  preamble: "Mary ist sicher.",
  gla: ["Mary", "ist", "sicher."],
});
assertGloss(lines(String.raw`\ex \begingl \glpreamble Mary ist`, "sicher.//", String.raw`\gla Mary //`, String.raw`\endgl \xe`), {
  preamble: "Mary ist sicher.",
  gla: ["Mary"],
});

// Exceptional \gla items: + breaks the line, @ joins two items and \nogloss
// has nothing below it. None of them takes an item on the lower levels.
assertGloss(lines(
  String.raw`\gla Mary ist sicher, + dass es @ den \nogloss{[[} Hans`,
  String.raw`\glb Mary is sure that it the Hans`,
), {
  gla: ["Mary", "ist", "sicher,", "dass", "es", "den", "[[", "Hans"],
  glaLayout: { breaks: [3], joins: [5], nogloss: [6] },
  glb: ["Mary", "is", "sure", "that", "it", "the", "Hans"],
});
assertGloss(String.raw`\gla + a @ + b @`, { gla: ["a", "b"], glaLayout: { breaks: [1], joins: [], nogloss: [] } });
assertGloss(String.raw`\glb A + B`, { glb: ["A", "+", "B"] });
assertGloss(String.raw`\gla \nogloss{{\textit{t}}]} x`, { gla: [String.raw`{\textit{t}}]`, "x"], glaLayout: { breaks: [], joins: [], nogloss: [0] } });

// Items split on spaces outside braces; empty braces keep an empty column.
assert.deepEqual(tokenizeGlossLevel("a {out to throw} {} the-\\textsc{3 acc}"), ["a", "{out to throw}", "{}", "the-\\textsc{3 acc}"]);
assert.deepEqual(tokenizeGlossLevel(String.raw`a\ b c`), [String.raw`a\ b`, "c"]);
assert.deepEqual(tokenizeGlossLevel("a } b"), ["a", "}", "b"]);
assert.deepEqual(tokenizeGlossLevel(""), []);

// Plain text, comments and empty content.
const plain = parseGloss(lines("% source: field notes", String.raw`ama \textit{sola}!`, "", "second line"));
assert.equal(plain.kind, "plain");
assert.deepEqual(plain.plainLines, [String.raw`ama \textit{sola}!`, "second line"]);
assert.deepEqual(plain.comments, ["source: field notes"]);
assert.deepEqual(plain.issues, []);
assert.deepEqual(parseGloss(String.raw`\ex plain sentence \xe`).plainLines, ["plain sentence"]);
assert.equal(parseGloss(" \n % only a comment").kind, "empty");
assert.equal(parseGloss("").kind, "empty");
assert.deepEqual(issueCodes(String.raw`\c{c}a and more`), [], "an inline command with braces starts plain text");
const commented = assertGloss(lines(String.raw`\gla a`, "% check this", String.raw`\ft x`), { gla: ["a"], ft: "x" });
assert.deepEqual(commented.comments, ["check this"]);

// Text after a closed level and repeated levels are reported, never dropped
// silently.
assert.deepEqual(parseGloss(lines(String.raw`\gla a //`, "stray words", String.raw`\glb A`)).issues, [{ code: "stray_line", line: 2 }]);
const strayThenLevel = parseGloss(lines(String.raw`\gla a //`, String.raw`stray \glb A`));
assert.deepEqual(strayThenLevel.issues, [{ code: "stray_line", line: 2 }]);
assert.deepEqual(strayThenLevel.gloss.glb, ["A"], "a level after stray text on the same line is still read");
assert.deepEqual(issueCodes(lines(String.raw`\gla a`, String.raw`\endgl stray`)), ["stray_line"]);
assert.deepEqual(issueCodes(lines(String.raw`\glb a`, String.raw`\glb b`)), ["duplicate_level"]);
assert.deepEqual(parseGloss(lines(String.raw`\glb a`, String.raw`\glb b`)).gloss.glb, ["a"], "the first repeated level is kept");
assert.deepEqual(parseGloss(lines("Mary.", String.raw`\glpreamble Mary //`, String.raw`\gla a`)).issues, [
  { code: "duplicate_level", line: 1, level: "preamble" },
]);

// Block commands outside a level are skipped and noted; inside a level they
// are text.
const pex = parseGloss(lines(String.raw`\pex`, String.raw`\a one`, String.raw`\a two`, String.raw`\xe`));
assert.deepEqual(pex.issues, [{ code: "duplicate_level", line: 3, level: "gla" }]);
assert.deepEqual(pex.notices, [{ code: "unknown_command", line: 1, command: String.raw`\pex` }]);
const skipped = assertGloss(lines(String.raw`\gla a //`, String.raw`\lingset{glspace=1em}`, String.raw`\glb A //`), { gla: ["a"], glb: ["A"] });
assert.deepEqual(skipped.notices, [{ code: "unknown_command", line: 2, command: String.raw`\lingset` }]);
assertGloss(lines(String.raw`\gla a`, String.raw`\gbl A`), { gla: ["a", String.raw`\gbl`, "A"] });
assert.deepEqual(parseGloss(String.raw`\pex plain`).plainLines, [String.raw`\pex plain`], "without levels every line is plain text");

// Old data stored line breaks as backslash-n; import converts them, and
// commands such as \nogloss stay. At runtime a backslash-n is text.
assert.equal(normalizeGlossLineBreaks(String.raw`\gla a\n\glb b\nogloss`), lines(String.raw`\gla a`, String.raw`\glb b\nogloss`));
assertGloss(String.raw`\gla a b\n`, { gla: ["a", String.raw`b\n`] });

// Search text keeps every level, plain line and comment without markup.
assert.equal(
  glossSearchText(lines("Pre", String.raw`\gla the-\textsc{acc} {out to}`, String.raw`\ft saw`, "% note")),
  lines("Pre", "the-acc out to", "saw", "note"),
);

// Inline formatting.
assert.deepEqual(parseGlossInline(String.raw`the-\textsc{acc}`), [
  { type: "text", value: "the-" },
  { type: "style", style: "smallCaps", children: [{ type: "text", value: "acc" }] },
]);
assert.deepEqual(parseGlossInline(String.raw`\textbf{a \textit{b}} \textnormal{c}`), [
  {
    type: "style",
    style: "bold",
    children: [
      { type: "text", value: "a " },
      { type: "style", style: "italic", children: [{ type: "text", value: "b" }] },
    ],
  },
  { type: "text", value: " " },
  { type: "style", style: "normal", children: [{ type: "text", value: "c" }] },
]);
assert.deepEqual(parseGlossInline(String.raw`{\sc pl} {\scshape du}`), [
  { type: "style", style: "smallCaps", children: [{ type: "text", value: "pl" }] },
  { type: "text", value: " " },
  { type: "style", style: "smallCaps", children: [{ type: "text", value: "du" }] },
]);
assert.deepEqual(parseGlossInline("{out to throw}"), [{ type: "text", value: "out to throw" }]);
assert.deepEqual(parseGlossInline("{}"), []);
assert.deepEqual(parseGlossInline(String.raw`\nogloss{x} $_i$ \textbf no-brace`), [
  { type: "text", value: String.raw`\nogloss{x} $_i$ \textbf no-brace` },
]);
assert.deepEqual(parseGlossInline(String.raw`50\% \& \"u`), [{ type: "text", value: String.raw`50% & \"u` }]);
assert.deepEqual(parseGlossInline(String.raw`\textsc{open`), [{ type: "text", value: String.raw`\textsc{open` }]);
assert.equal(glossInlinePlainText(String.raw`the-\textsc{acc} \textsc{a\textnormal{b}c} {x y}`), "the-acc abc x y");

// ExPex output: aliases and missing wrappers are normalised, the corpus ID
// becomes the label, and the item's own \ex options and label are dropped.
assert.deepEqual(glossToExpex(String.raw`\a wapm -a // \b see \textsc{acc} // \ft 'saw them'`, "item-1"), {
  text: lines(
    String.raw`\ex<item-1>`,
    String.raw`\begingl`,
    String.raw`\gla wapm -a //`,
    String.raw`\glb see \textsc{acc} //`,
    String.raw`\glft 'saw them' //`,
    String.raw`\endgl`,
    String.raw`\xe`,
  ),
  verbatim: false,
});
assert.equal(required(glossToExpex(lines(
  String.raw`\ex[everygla=]<old> \begingl[glstyle=wrap]`,
  "Before the levels",
  String.raw`\lingset{everyglb=}`,
  String.raw`\gla + a @ b \nogloss{c} d //`,
  String.raw`\glb A B D //`,
  String.raw`\c x y z //`,
  String.raw`\glft t// \endgl \xe`,
  "% kept comment",
), "item-2")).text, lines(
  String.raw`\ex<item-2>`,
  "% kept comment",
  String.raw`\begingl`,
  String.raw`\glpreamble Before the levels //`,
  String.raw`\gla a @ b \nogloss{c} d //`,
  String.raw`\glb A B D //`,
  String.raw`\glc x y z //`,
  String.raw`\glft t //`,
  String.raw`\endgl`,
  String.raw`\xe`,
));
// Lone special characters are escaped; commands, escapes and $...$ pass
// through, and a // the reader kept as text cannot end the ExPex level.
assert.equal(
  required(glossToExpex(String.raw`\gla 50% a_b #1 x^2 ~ R&D \% $x_i$ \"o //kat// //`, "id")).text.split("\n")[2],
  String.raw`\gla 50\% a\_b \#1 x{}\textasciicircum{}2 {}\textasciitilde{} R\&D \% $x_i$ \"o /{}/kat/{}/ //`,
);
assert.equal(required(glossToExpex(String.raw`\ft costs $5`, "id")).text.split("\n")[2], String.raw`\glft costs \$5 //`);
// Plain text keeps its lines; an ID that would break the label is left out.
assert.equal(required(glossToExpex("one line\n% note\nnext & last", "a<b")).text, lines(String.raw`\ex`, "% note", "one line", String.raw`next \& last`, String.raw`\xe`));
// Items with parse issues are copied as written; empty content has nothing.
assert.deepEqual(glossToExpex(String.raw`\gla a //` + "\nstray", "id"), { text: String.raw`\gla a //` + "\nstray", verbatim: true });
assert.equal(glossToExpex("% only a comment", "id"), null);
assert.equal(glossToExpex("", "id"), null);

// A whole group: items in order with a blank line between them; an item with
// parse issues is commented out under a heading that names a label-safe ID
// only, and empty items are skipped.
assert.deepEqual(glossGroupToExpex([
  { id: "g-1", content: String.raw`\gla a // \ft one` },
  { id: "g-2", content: "% only a comment" },
  { id: "g-3", content: lines(String.raw`\gla b //`, "stray", "", String.raw`\glb B`) },
  { id: "bad\nid", content: `${String.raw`\gla c //`}\r\nstray` },
  { id: "g-4", content: "plain" },
]), {
  text: lines(
    String.raw`\ex<g-1>`, String.raw`\begingl`, String.raw`\gla a //`, String.raw`\glft one //`, String.raw`\endgl`, String.raw`\xe`,
    "",
    "% g-3: not parsed, copied as comments", String.raw`% \gla b //`, "% stray", "%", String.raw`% \glb B`,
    "",
    "% Corpus item not parsed, copied as comments", String.raw`% \gla c //`, "% stray",
    "",
    String.raw`\ex<g-4>`, "plain", String.raw`\xe`,
  ),
  count: 4,
  verbatimCount: 2,
  emptyCount: 1,
});
assert.deepEqual(glossGroupToExpex([{ id: "e", content: "" }]), { text: "", count: 0, verbatimCount: 0, emptyCount: 1 });

// Source positions: every item and word the rendering shows starts at its own
// text in the source, over wrapped lines, indents, comments, shells, CRLF and
// several levels on one line.
const positioned = [
  "% note \\gla not here",
  String.raw`  \ex[a=b]<t> Before  the levels`,
  "second preamble line",
  String.raw`\begingl \gla one + {two three} @ a-\textsc{b}`,
  String.raw`   wrapped \nogloss{[} one // \glb A {} C`,
  String.raw`D // \c x y //`,
  String.raw`\glft 'free  \textbf{bold words} one'// \endgl \xe`,
];
["\n", "\r\n"].forEach((lineBreak) => {
  const source = positioned.join(lineBreak);
  const textAt = (area: GlossPieceKey | "raw", index: number, line?: number) => {
    const start = glossSourceStart(source, { area, index, line });
    return start === -1 ? null : source.slice(start).split(/\r?\n/)[0];
  };
  const startsWith = (area: GlossPieceKey, expected: string[]) => expected.forEach((text, index) => {
    assert.ok(textAt(area, index)?.startsWith(text), `${area} ${index} starts at ${textAt(area, index)}`);
  });
  startsWith("gla", ["one +", "{two three}", String.raw`a-\textsc{b}`, "wrapped", String.raw`\nogloss{[}`, "one //"]);
  startsWith("glb", ["A {}", "{} C", "C", "D //"]);
  startsWith("glc", ["x y", "y //"]);
  startsWith("ft", ["'free", String.raw`\textbf{bold words}`, "one'//"]);
  startsWith("preamble", ["Before", "the levels", "levels", "second preamble", "preamble line", "line"]);
  assert.equal(parseGloss(source).gloss.gla.length, 6, "+ and @ are not counted");
  assert.equal(textAt("gla", 6), null, "an item past the end has no position");
  assert.equal(required(textAt("raw", 1, 2)).startsWith("preamble line"), true, "source shown as written is found by line and word");
  const plainSource = ["% note", "  ama {a b} last", "", "second line"].join(lineBreak);
  const plainAt = (line: number, index: number) => plainSource.slice(glossSourceStart(plainSource, { area: "plain", line, index }));
  assert.ok(plainAt(0, 1).startsWith("{a b}"));
  assert.ok(plainAt(1, 1).startsWith("line"), "plain lines skip comments and blank lines");
  assert.equal(glossSourceStart(plainSource, { area: "plain", line: 5, index: 0 }), -1);
});
assert.equal(glossSourceStart("", { area: "gla", index: 0 }), -1);

// Paired braces: | marks the caret. A null edit leaves the key to the browser.
function typeBrace(marked: string, input: string) {
  const caret = marked.indexOf("|");
  const value = marked.replace("|", "");
  const edit = glossBraceEdit(value, caret, input);
  if (!edit) {
    return null;
  }
  const result = value.slice(0, edit.start) + edit.text + value.slice(edit.end);
  assert.equal(edit.selectionStart, edit.selectionEnd);
  return `${result.slice(0, edit.selectionStart)}|${result.slice(edit.selectionStart)}`;
}
assert.equal(typeBrace(String.raw`\textsc|`, "{"), String.raw`\textsc{|}`);
assert.equal(typeBrace("a | b", "{"), "a {|} b");
assert.equal(typeBrace("a |\nb", "{"), "a {|}\nb");
assert.equal(typeBrace("a |b", "{"), null, "before text a brace is typed alone");
assert.equal(typeBrace("{|}", "{"), null);
assert.equal(typeBrace("\\|", "{"), null, "an escaped brace is a character");
assert.equal(typeBrace("\\\\|", "{"), "\\\\{|}");
assert.equal(typeBrace("{ab|}", "}"), "{ab}|");
assert.equal(typeBrace("{a {b|}", "}"), null, "an unclosed brace still gets its own }");
assert.equal(typeBrace("{a\\|}", "}"), null);
assert.equal(typeBrace("ab|", "}"), null);
assert.equal(typeBrace("a {|} b", "Backspace"), "a | b");
assert.equal(typeBrace("{a|}", "Backspace"), null);
assert.equal(typeBrace("\\{|}", "Backspace"), null);
assert.equal(typeBrace("a|", "x"), null);

// Formatting shortcuts: wrap a selection, insert an empty mark at a caret,
// and remove a mark of the same command around the caret or selection.
const applyMark = (value: string, start: number, end: number, command: string) => {
  const edit = toggleGlossInlineMark(value, start, end, command);
  return {
    value: value.slice(0, edit.start) + edit.text + value.slice(edit.end),
    selection: [edit.selectionStart, edit.selectionEnd],
  };
};
assert.deepEqual(applyMark("see acc", 4, 7, "textsc"), { value: String.raw`see \textsc{acc}`, selection: [16, 16] });
assert.deepEqual(applyMark("see ", 4, 4, "textbf"), { value: String.raw`see \textbf{}`, selection: [12, 12] });
assert.deepEqual(applyMark(String.raw`see \textsc{acc}`, 13, 13, "textsc"), { value: "see acc", selection: [5, 5] });
assert.deepEqual(applyMark(String.raw`see \textsc{acc}`, 12, 15, "textsc"), { value: "see acc", selection: [4, 7] });
assert.deepEqual(applyMark(String.raw`see \textsc{acc}`, 4, 16, "textsc"), { value: "see acc", selection: [4, 7] });
assert.deepEqual(applyMark(String.raw`\textbf{}`, 8, 8, "textbf"), { value: "", selection: [0, 0] });
// Only the innermost mark of the same command is removed; other commands
// around the caret are left alone and the new mark nests inside them.
assert.deepEqual(applyMark(String.raw`\textit{a \textit{b} c}`, 18, 18, "textit"), { value: String.raw`\textit{a b c}`, selection: [10, 10] });
assert.deepEqual(applyMark(String.raw`\textit{ab}`, 9, 10, "textbf"), { value: String.raw`\textit{a\textbf{b}}`, selection: [19, 19] });
// A caret just after a mark is outside it.
assert.deepEqual(applyMark(String.raw`\textsc{acc}`, 12, 12, "textsc"), { value: String.raw`\textsc{acc}\textsc{}`, selection: [20, 20] });

console.log("Gloss model checks passed.");
