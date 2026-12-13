export type GlossLevelKey = "gla" | "glb" | "glc" | "ft";
// The preamble is read like a level and kept with the levels.
export type GlossPieceKey = "preamble" | GlossLevelKey;

// A stretch of the source text and where it starts in it.
export interface SourcePiece {
  text: string;
  start: number;
}

// Which \gla items start a new line (+), join the previous one (@) or have nothing below them.
export interface GlaLayout {
  breaks: number[];
  joins: number[];
  nogloss: number[];
}

export interface GlossIssue {
  code: "duplicate_level" | "stray_line";
  line: number;
  level?: GlossPieceKey;
}

export interface GlossNotice {
  code: "unknown_command";
  line: number;
  command: string;
}

export type GlossKind = "empty" | "plain" | "gloss";

export interface ParsedGloss {
  kind: GlossKind;
  gloss: {
    preamble: string;
    gla: string[];
    glaLayout: GlaLayout;
    glb: string[];
    glc: string[];
    ft: string;
  };
  plainLines: string[];
  comments: string[];
  issues: GlossIssue[];
  notices: GlossNotice[];
}

interface GlossPieces {
  kind: GlossKind;
  levels: Partial<Record<GlossPieceKey, SourcePiece[]>>;
  plainLines: SourcePiece[][];
  comments: string[];
  issues: GlossIssue[];
  notices: GlossNotice[];
}

export type GlossInlineStyle = "bold" | "italic" | "smallCaps" | "normal";

export type GlossInlineNode =
  | { type: "text"; value: string }
  | { type: "style"; style: GlossInlineStyle; children: GlossInlineNode[] };

// One replacement in a text box and the selection afterwards.
export interface TextEdit {
  start: number;
  end: number;
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface ExpexText {
  text: string;
  verbatim: boolean;
}

export interface ExpexGroup {
  text: string;
  count: number;
  verbatimCount: number;
  emptyCount: number;
}

const GLOSS_LEVEL_KEYS: readonly GlossLevelKey[] = Object.freeze(["gla", "glb", "glc", "ft"]);
// Longer names first, so \glft is not read as an unknown \gl... and \gla
// wins over \a.
const LEVEL_MARKERS: readonly (readonly [string, GlossPieceKey])[] = Object.freeze([
  ["glpreamble", "preamble"],
  ["glft", "ft"],
  ["gla", "gla"],
  ["glb", "glb"],
  ["glc", "glc"],
  ["ft", "ft"],
  ["a", "gla"],
  ["b", "glb"],
  ["c", "glc"],
]);
// \b o and \c c are LaTeX accents, so the one-letter aliases only count
// where a level can start: at the start of a line or after a //.
const SHORT_LEVEL_ALIASES: readonly string[] = Object.freeze(["a", "b", "c"]);
const INLINE_STYLE_COMMANDS: Readonly<Record<string, GlossInlineStyle>> = Object.freeze({
  textbf: "bold",
  textit: "italic",
  textsc: "smallCaps",
  textnormal: "normal",
});
const GROUP_SMALL_CAPS_COMMANDS = Object.freeze(["scshape", "sc"]);
const ESCAPED_CHARACTERS = "%&#_${}";

// Older data stored line breaks as a literal backslash-n; JSON import turns
// them into real line breaks. A backslash-n followed by a letter is a command
// such as \nogloss and stays as written.
function normalizeGlossLineBreaks(value: unknown): string {
  return String(value || "").replace(/\\n(?![A-Za-z])/g, "\n");
}

function readLevelMarker(line: string, position: number, allowShortAliases: boolean): { key: GlossPieceKey; end: number } | null {
  if (line[position] !== "\\") {
    return null;
  }
  for (const [name, key] of LEVEL_MARKERS) {
    if (!allowShortAliases && SHORT_LEVEL_ALIASES.includes(name)) {
      continue;
    }
    const end = position + 1 + name.length;
    if (line.startsWith(name, position + 1) && (end === line.length || /\s/.test(line[end]))) {
      return { key, end };
    }
  }
  return null;
}

// \ex and \begingl may carry [options]; \ex may also carry a <tag>.
function readWrapper(line: string, position: number): { end: number } | null {
  const match = /^\\(ex|begingl|endgl|xe)(?![A-Za-z])/.exec(line.slice(position));
  if (!match) {
    return null;
  }
  let end = position + match[0].length;
  if (match[1] === "ex" || match[1] === "begingl") {
    const options = /^\s*\[[^\]]*\]/.exec(line.slice(end));
    end += options ? options[0].length : 0;
  }
  if (match[1] === "ex") {
    const tag = /^\s*<[^<>]*>/.exec(line.slice(end));
    end += tag ? tag[0].length : 0;
  }
  return { end };
}

function skipSpaces(line: string, position: number): number {
  let index = position;
  while (index < line.length && /\s/.test(line[index])) {
    index += 1;
  }
  return index;
}

// Reads text up to the next boundary on the line: a // that closes the
// level, a full level marker or wrapper after a space, or the line end.
// A // closes only before the line end, a marker or a wrapper, and never
// inside braces, so //kat// mid-line stays text.
function scanSegment(line: string, start: number): { contentEnd: number; next: number; closed: boolean } {
  let depth = 0;
  for (let index = start; index < line.length; index += 1) {
    const char = line[index];
    if (char === "\\") {
      if (depth === 0 && index > start && /\s/.test(line[index - 1])
        && (readLevelMarker(line, index, false) || readWrapper(line, index))) {
        return { contentEnd: index, next: index, closed: false };
      }
      index += 1;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && char === "/" && line[index + 1] === "/") {
      const next = skipSpaces(line, index + 2);
      if (next === line.length || readLevelMarker(line, next, true) || readWrapper(line, next)) {
        return { contentEnd: index, next, closed: true };
      }
    }
  }
  return { contentEnd: line.length, next: line.length, closed: false };
}

// Block commands such as \pex or \lingset start a line or segment; inline
// styles do not.
function unknownBlockCommand(text: string): string {
  const match = /^\\([A-Za-z]+)/.exec(text);
  return match && !Object.hasOwn(INLINE_STYLE_COMMANDS, match[1]) ? match[0] : "";
}

// Exceptional \gla items, as in ExPex: + starts a new line, @ joins the
// next item to the previous one, and an item starting with \nogloss has
// nothing below it. Lower levels align with the remaining items.
function readGlaItems(tokens: readonly SourcePiece[]): { items: string[]; starts: number[]; layout: GlaLayout } {
  const items: string[] = [];
  const starts: number[] = [];
  const layout: GlaLayout = { breaks: [], joins: [], nogloss: [] };
  let pending = "";
  tokens.forEach(({ text: token, start }) => {
    if (token === "+" || token === "@") {
      if (items.length && pending !== "+") {
        pending = token;
      }
      return;
    }
    let text = token;
    const nogloss = /^\\nogloss(?![A-Za-z])\s*/.exec(token);
    if (nogloss) {
      const rest = token.slice(nogloss[0].length);
      const close = rest.startsWith("{") ? findGroupEnd(rest, 0) : -1;
      text = close === -1 ? rest : rest.slice(1, close) + rest.slice(close + 1);
      layout.nogloss.push(items.length);
    }
    if (pending === "+") {
      layout.breaks.push(items.length);
    } else if (pending === "@") {
      layout.joins.push(items.length);
    }
    pending = "";
    items.push(text);
    starts.push(start);
  });
  return { items, starts, layout };
}

// Reads a gloss source text the way ExPex does. A level runs from its
// marker to the closing //, the next marker or a wrapper, across lines, so
// a long \gla may wrap. Text before the first level is the preamble, like
// \glpreamble. Lines starting with %, the ExPex wrappers and block commands
// outside a level are skipped; the commands are kept in notices. Text after
// a closed level and a repeated level are issues, so the caller can show the
// source instead of losing part of it. Content without levels is plain text,
// line by line.
function parseGloss(value: unknown): ParsedGloss {
  const { kind, levels, plainLines, comments, issues, notices } = readGlossPieces(value);
  const levelText = (key: GlossPieceKey) => joinPieces(levels[key]);
  const gla = readGlaItems(glossLevelTokens(levelText("gla")));
  return {
    kind,
    gloss: {
      preamble: levelText("preamble"),
      gla: gla.items,
      glaLayout: gla.layout,
      glb: tokenizeGlossLevel(levelText("glb")),
      glc: tokenizeGlossLevel(levelText("glc")),
      ft: levelText("ft"),
    },
    plainLines: plainLines.map(joinPieces),
    comments,
    issues,
    notices,
  };
}

// The levels and plain lines as pieces of the source, { text, start }: a
// level that wraps over lines has one piece per line.
function readGlossPieces(value: unknown): GlossPieces {
  const levels: GlossPieces["levels"] = {};
  const leading: { line: number; piece: SourcePiece; command: string }[] = [];
  const comments: string[] = [];
  const issues: GlossIssue[] = [];
  const notices: GlossNotice[] = [];
  let current: { key: GlossPieceKey; discard: boolean } | null = null;
  let closed = false;
  sourceLines(value).forEach(({ text: rawLine, start: rawStart }, lineIndex) => {
    const line = rawLine.trim();
    const lineStart = rawStart + rawLine.length - rawLine.trimStart().length;
    if (!line) {
      return;
    }
    if (line.startsWith("%")) {
      comments.push(line.slice(1).trim());
      return;
    }
    const lineNumber = lineIndex + 1;
    let position = 0;
    let segmentStart = true;
    while (position < line.length) {
      position = skipSpaces(line, position);
      if (position >= line.length) {
        break;
      }
      const wrapper = readWrapper(line, position);
      if (wrapper) {
        if (current) {
          current = null;
          closed = true;
        }
        position = wrapper.end;
        segmentStart = true;
        continue;
      }
      const marker = readLevelMarker(line, position, segmentStart);
      if (marker) {
        if (Object.hasOwn(levels, marker.key)) {
          issues.push({ code: "duplicate_level", line: lineNumber, level: marker.key });
          current = { key: marker.key, discard: true };
        } else {
          levels[marker.key] = [];
          current = { key: marker.key, discard: false };
        }
        position = marker.end;
        segmentStart = false;
        continue;
      }
      const segment = scanSegment(line, position);
      const text = line.slice(position, segment.contentEnd).trim();
      const piece = { text, start: lineStart + position };
      if (current) {
        if (!current.discard && text) {
          // A kept level got its list when its marker was read.
          levels[current.key]!.push(piece);
        }
      } else if (closed) {
        const command = unknownBlockCommand(text);
        const last = issues[issues.length - 1];
        if (command) {
          notices.push({ code: "unknown_command", line: lineNumber, command });
        } else if (text && !(last?.code === "stray_line" && last.line === lineNumber)) {
          issues.push({ code: "stray_line", line: lineNumber });
        }
      } else if (text) {
        leading.push({ line: lineNumber, piece, command: unknownBlockCommand(text) });
      }
      if (segment.closed) {
        current = null;
        closed = true;
      }
      position = segment.next;
      segmentStart = segment.closed;
    }
  });
  const hasLevels = Object.keys(levels).length > 0;
  if (!hasLevels) {
    const plainLines: SourcePiece[][] = [];
    leading.forEach(({ line, piece }, index) => {
      if (index > 0 && leading[index - 1].line === line) {
        plainLines[plainLines.length - 1].push(piece);
      } else {
        plainLines.push([piece]);
      }
    });
    return { kind: plainLines.length ? "plain" : "empty", levels, plainLines, comments, issues, notices };
  }
  const preamblePieces = leading.filter(({ command }) => !command).map(({ piece }) => piece);
  leading.filter(({ command }) => command).forEach(({ line, command }) => {
    notices.push({ code: "unknown_command", line, command });
  });
  if (preamblePieces.length) {
    if (Object.hasOwn(levels, "preamble")) {
      // The preamble pieces came from leading lines without a command.
      issues.push({ code: "duplicate_level", line: leading.find(({ command }) => !command)!.line, level: "preamble" });
    } else {
      levels.preamble = preamblePieces;
    }
  }
  notices.sort((left, right) => left.line - right.line);
  return { kind: "gloss", levels, plainLines: [], comments, issues, notices };
}

function sourceLines(value: unknown): SourcePiece[] {
  const text = String(value || "");
  const lines: SourcePiece[] = [];
  let start = 0;
  for (const match of text.matchAll(/\r?\n/g)) {
    lines.push({ text: text.slice(start, match.index), start });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start), start });
  return lines;
}

function joinPieces(pieces: readonly SourcePiece[] = []): string {
  return pieces.map(({ text }) => text).join(" ");
}

// Where a position in the joined pieces is in the source.
function pieceSourceStart(pieces: readonly SourcePiece[], position: number): number {
  let joinedStart = 0;
  for (const { text, start } of pieces) {
    if (position <= joinedStart + text.length) {
      return start + position - joinedStart;
    }
    joinedStart += text.length + 1;
  }
  return -1;
}

// Where an item or word shown for a text starts in that text, for jumping
// from the rendering to the source; -1 when there is none. `area` is a
// level, "preamble", "plain" (with the line) or "raw" (the source as shown
// for text with parse issues, with the line). \gla items count without +
// and @, like the items of parseGloss().
function glossSourceStart(
  value: unknown,
  { area, line = 0, index }: { area: GlossPieceKey | "plain" | "raw"; line?: number; index: number },
): number {
  if (area === "raw") {
    const source = sourceLines(value)[line];
    const word = source && glossLevelTokens(source.text)[index];
    return word ? source.start + word.start : -1;
  }
  const { levels, plainLines } = readGlossPieces(value);
  const pieces = (area === "plain" ? plainLines[line] : levels[area]) || [];
  const tokens = glossLevelTokens(joinPieces(pieces));
  const start = area === "gla" ? readGlaItems(tokens).starts[index] : tokens[index]?.start;
  return start === undefined ? -1 : pieceSourceStart(pieces, start);
}

// Splits a level into aligned items. Only spaces outside braces separate
// items, so {out to throw} and \textsc{3 acc} stay one item each.
function tokenizeGlossLevel(value: unknown): string[] {
  return glossLevelTokens(value).map(({ text }) => text);
}

// The same items with where each starts in the level text.
function glossLevelTokens(value: unknown): SourcePiece[] {
  const tokens: SourcePiece[] = [];
  let depth = 0;
  let current = "";
  const finish = (end: number) => {
    if (current) {
      tokens.push({ text: current, start: end - current.length });
    }
    current = "";
  };
  const text = String(value || "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && index + 1 < text.length) {
      current += char + text[index + 1];
      index += 1;
      continue;
    }
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth = Math.max(0, depth - 1);
    }
    if (depth === 0 && /\s/.test(char)) {
      finish(index);
    } else {
      current += char;
    }
  }
  finish(text.length);
  return tokens;
}

function findGroupEnd(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") {
      index += 1;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function pushText(nodes: GlossInlineNode[], value: string): void {
  if (!value) {
    return;
  }
  const last = nodes[nodes.length - 1];
  if (last?.type === "text") {
    last.value += value;
  } else {
    nodes.push({ type: "text", value });
  }
}

// Reads the inline formatting of one item or line. \textbf, \textit,
// \textsc, \textnormal and {\sc ...} become style nodes, plain braces
// group without showing, and other commands stay as written text.
function parseGlossInline(value: unknown): GlossInlineNode[] {
  const text = String(value || "");
  const nodes: GlossInlineNode[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      const command = /^\\([A-Za-z]+)/.exec(text.slice(index));
      if (!command) {
        const next = text[index + 1] || "";
        pushText(nodes, ESCAPED_CHARACTERS.includes(next) && next ? next : char + next);
        index += 1 + next.length;
        continue;
      }
      const commandEnd = index + command[0].length;
      const style = INLINE_STYLE_COMMANDS[command[1]];
      if (style && text[commandEnd] === "{") {
        const close = findGroupEnd(text, commandEnd);
        if (close !== -1) {
          nodes.push({ type: "style", style, children: parseGlossInline(text.slice(commandEnd + 1, close)) });
          index = close + 1;
          continue;
        }
      }
      let literalEnd = commandEnd;
      while (text[literalEnd] === "{") {
        const close = findGroupEnd(text, literalEnd);
        if (close === -1) {
          break;
        }
        literalEnd = close + 1;
      }
      pushText(nodes, text.slice(index, literalEnd));
      index = literalEnd;
      continue;
    }
    if (char === "{") {
      const close = findGroupEnd(text, index);
      if (close === -1) {
        pushText(nodes, char);
        index += 1;
        continue;
      }
      const inner = text.slice(index + 1, close);
      const smallCaps = GROUP_SMALL_CAPS_COMMANDS
        .map((name) => new RegExp(`^\\\\${name}(?![A-Za-z])\\s*`).exec(inner))
        .find(Boolean);
      if (smallCaps) {
        nodes.push({ type: "style", style: "smallCaps", children: parseGlossInline(inner.slice(smallCaps[0].length)) });
      } else {
        parseGlossInline(inner).forEach((node) => (
          node.type === "text" ? pushText(nodes, node.value) : nodes.push(node)
        ));
      }
      index = close + 1;
      continue;
    }
    pushText(nodes, char);
    index += 1;
  }
  return nodes;
}

function glossInlinePlainText(value: unknown): string {
  const flatten = (nodes: GlossInlineNode[]): string => nodes
    .map((node) => (node.type === "text" ? node.value : flatten(node.children)))
    .join("");
  return flatten(parseGlossInline(value));
}

// The text a search should see: the preamble, every level, plain line and
// comment with the inline formatting removed, so the-acc matches
// the-\textsc{acc}.
function glossSearchText(value: unknown): string {
  const parsed = parseGloss(value);
  return [
    parsed.gloss.preamble,
    ...GLOSS_LEVEL_KEYS.map((key) => (key === "ft" ? parsed.gloss.ft : parsed.gloss[key].join(" "))),
    ...parsed.plainLines,
    ...parsed.comments,
  ]
    .filter(Boolean)
    .map(glossInlinePlainText)
    .join("\n");
}

// The edit for a formatting shortcut or button on a text box, as one
// replacement and the selection afterwards. Inside a mark of the same
// command, or with the whole mark selected, the mark is removed and its
// text kept. Otherwise a selection is wrapped with the caret after the
// closing brace, and a caret gets an empty mark with the caret inside.
function toggleGlossInlineMark(value: unknown, selectionStart: number, selectionEnd: number, command: string): TextEdit {
  const text = String(value || "");
  const open = `\\${command}{`;
  let mark: { from: number; brace: number; close: number; whole: boolean } | null = null;
  for (let from = text.indexOf(open); from !== -1; from = text.indexOf(open, from + 1)) {
    const brace = from + open.length - 1;
    const close = findGroupEnd(text, brace);
    if (close === -1) {
      continue;
    }
    if (selectionStart === from && selectionEnd === close + 1) {
      mark = { from, brace, close, whole: true };
      break;
    }
    // Marks are found in order, so a later one that still contains the
    // selection is nested in the earlier one.
    if (from < selectionStart && selectionEnd <= close) {
      mark = { from, brace, close, whole: false };
    }
  }
  if (mark) {
    const inner = text.slice(mark.brace + 1, mark.close);
    const shift = mark.brace + 1 - mark.from;
    const place = (position: number) => Math.min(Math.max(position - shift, mark.from), mark.from + inner.length);
    return {
      start: mark.from,
      end: mark.close + 1,
      text: inner,
      selectionStart: mark.whole ? mark.from : place(selectionStart),
      selectionEnd: mark.whole ? mark.from + inner.length : place(selectionEnd),
    };
  }
  const selected = text.slice(selectionStart, selectionEnd);
  const caret = selectionStart + open.length + selected.length + (selected ? 1 : 0);
  return {
    start: selectionStart,
    end: selectionEnd,
    text: `${open}${selected}}`,
    selectionStart: caret,
    selectionEnd: caret,
  };
}

// A character written after an odd number of backslashes is escaped.
function isEscapedAt(text: string, position: number): boolean {
  let slashes = 0;
  while (text[position - 1 - slashes] === "\\") {
    slashes += 1;
  }
  return slashes % 2 === 1;
}

function bracesAreBalanced(text: string): boolean {
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
    } else if (text[index] === "{") {
      depth += 1;
    } else if (text[index] === "}") {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

// The edit that keeps braces paired while typing at a caret, or null to type
// as usual: { gets its } when only a space or nothing follows on the line,
// } steps over a } that already closes a balanced text, and Backspace
// between an empty pair removes both. Escaped braces are plain characters.
function glossBraceEdit(value: unknown, caret: number, input: string): TextEdit | null {
  const text = String(value || "");
  const next = text[caret] || "";
  if (input === "{") {
    return (!next || /\s/.test(next)) && !isEscapedAt(text, caret)
      ? { start: caret, end: caret, text: "{}", selectionStart: caret + 1, selectionEnd: caret + 1 }
      : null;
  }
  if (input === "}") {
    return next === "}" && !isEscapedAt(text, caret) && bracesAreBalanced(text)
      ? { start: caret, end: caret, text: "", selectionStart: caret + 1, selectionEnd: caret + 1 }
      : null;
  }
  if (input === "Backspace") {
    return next === "}" && text[caret - 1] === "{" && !isEscapedAt(text, caret - 1)
      ? { start: caret - 1, end: caret + 1, text: "", selectionStart: caret - 1, selectionEnd: caret - 1 }
      : null;
  }
  return null;
}

// Special characters that would break the LaTeX output are escaped unless
// they are already part of a command. \command and \x pass through, a
// $...$ pair is math and passes through, and a $ without a partner is a
// dollar sign. Braces are grouping and stay as written. ExPex misreads a
// \gla item that starts with \textasciitilde or \textasciicircum (pdflatex,
// TeX Live 2026), so those two always follow an empty group.
const EXPEX_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  "%": "\\%",
  _: "\\_",
  "&": "\\&",
  "#": "\\#",
  $: "\\$",
  "^": "{}\\textasciicircum{}",
  "~": "{}\\textasciitilde{}",
});

function escapeExpexText(value: unknown): string {
  const text = String(value || "");
  let output = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      // The pattern matches a lone backslash too, so there is always a match.
      const command = /^\\(?:[A-Za-z]+|.)?/s.exec(text.slice(index))![0];
      output += command;
      index += command.length;
      continue;
    }
    if (char === "$") {
      const close = text.indexOf("$", index + 1);
      if (close !== -1 && text[close - 1] !== "\\") {
        output += text.slice(index, close + 1);
        index = close + 1;
        continue;
      }
    }
    output += EXPEX_ESCAPES[char] || char;
    index += 1;
  }
  return output;
}

// An ExPex label is read up to the closing >; imported IDs are free text,
// so an ID with characters that would end or break the label is left out.
function expexLabel(id: unknown): string {
  return /^[A-Za-z0-9:._-]+$/.test(String(id || "")) ? `<${id}>` : "";
}

function expexGlaLine(items: readonly string[], layout: GlaLayout): string {
  const tokens: string[] = [];
  items.forEach((item, index) => {
    if (layout.breaks.includes(index)) {
      tokens.push("+");
    } else if (layout.joins.includes(index)) {
      tokens.push("@");
    }
    tokens.push(layout.nogloss.includes(index) ? `\\nogloss{${item}}` : item);
  });
  return tokens.join(" ");
}

// Writes one corpus item as a complete ExPex example labelled with its ID:
// aliases become \gla, \glb, \glc and \glft, every level is one line closed
// with //, and the preamble becomes \glpreamble. Comments are kept; block
// commands that the reader skips are left out, like the item's own \ex
// options and label. Plain text becomes \ex text \xe. An item with parse
// issues is copied as written, so nothing the reader could not place is
// lost; verbatim tells the caller to say so. Empty content has nothing to
// copy and returns null.
function glossToExpex(content: unknown, id: unknown): ExpexText | null {
  const parsed = parseGloss(content);
  if (parsed.issues.length) {
    return { text: String(content || "").trim(), verbatim: true };
  }
  if (parsed.kind === "empty") {
    return null;
  }
  const lines = [`\\ex${expexLabel(id)}`, ...parsed.comments.map((comment) => `% ${comment}`)];
  if (parsed.kind === "plain") {
    lines.push(...parsed.plainLines.map(escapeExpexText));
  } else {
    const { gloss } = parsed;
    const levels = [
      ["glpreamble", gloss.preamble],
      ["gla", expexGlaLine(gloss.gla, gloss.glaLayout)],
      ["glb", gloss.glb.join(" ")],
      ["glc", gloss.glc.join(" ")],
      ["glft", gloss.ft],
    ].filter(([, text]) => text);
    // The reader keeps a // inside a level as text, but ExPex ends the
    // level at the first one; /{}/ prints the same two slashes.
    lines.push(
      "\\begingl",
      ...levels.map(([name, text]) => `\\${name} ${escapeExpexText(text).replaceAll("//", "/{}/")} //`),
      "\\endgl",
    );
  }
  lines.push("\\xe");
  return { text: lines.join("\n"), verbatim: false };
}

// Writes a whole group in order, one blank line between items. An item the
// reader could not place is commented out line by line under a heading, so
// it cannot break the examples after it; the heading names the ID only when
// it is safe as a label, because an imported ID can hold a line break that
// would end the comment. Empty items are left out and counted.
function glossGroupToExpex(items: readonly { id: unknown; content: unknown }[]): ExpexGroup {
  const parts: string[] = [];
  let verbatimCount = 0;
  let emptyCount = 0;
  items.forEach(({ id, content }) => {
    const result = glossToExpex(content, id);
    if (!result) {
      emptyCount += 1;
      return;
    }
    if (!result.verbatim) {
      parts.push(result.text);
      return;
    }
    verbatimCount += 1;
    const heading = expexLabel(id)
      ? `% ${id}: not parsed, copied as comments`
      : "% Corpus item not parsed, copied as comments";
    parts.push([heading, ...result.text.split(/\r\n|\r|\n/).map((line) => `% ${line}`.trimEnd())].join("\n"));
  });
  return { text: parts.join("\n\n"), count: parts.length, verbatimCount, emptyCount };
}

export {
  GLOSS_LEVEL_KEYS,
  glossBraceEdit,
  glossGroupToExpex,
  glossInlinePlainText,
  glossLevelTokens,
  glossSearchText,
  glossSourceStart,
  glossToExpex,
  normalizeGlossLineBreaks,
  parseGloss,
  parseGlossInline,
  toggleGlossInlineMark,
  tokenizeGlossLevel,
};
