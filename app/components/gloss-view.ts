// Read-only column layout, localized diagnostics and native text edits.
// The source text is projected as text nodes by the Vue GlossText component.
import { formatText } from "../core/i18n.ts";
import type { GlaLayout, GlossIssue, ParsedGloss, TextEdit } from "../../lib/gloss-model.mts";
import * as glossModel from "../../lib/gloss-model.mts";

type Row = { key: "gla" | "glb" | "glc"; tokens: string[] };
type Column = {
  breakBefore: boolean;
  joinBefore: boolean;
  cells: ({ value: string; index: number } | null)[];
};

export const GlossView = (() => {
  function glossSourceLines(content: string) {
    return String(content || "").split(/\r?\n/);
  }

  function glossIssueText(issue: GlossIssue) {
    if (issue.code === "duplicate_level") {
      const level = issue.level === "preamble" ? "glpreamble" : issue.level;
      return formatText("glossIssueDuplicateLevel", { line: issue.line, level: `\\${level}` });
    }
    return formatText("glossIssueStrayLine", { line: issue.line });
  }

  const GLOSS_FORMAT_COMMANDS = Object.freeze([
    { command: "textbf", key: "b", label: "glossFormatBold" },
    { command: "textit", key: "i", label: "glossFormatItalic" },
    { command: "textsc", key: "k", label: "glossFormatSmallCaps" },
  ]);

  // The edit goes through execCommand so that it joins the box's undo history
  // and fires input like typing does; assigning the value would do neither.
  // An edit that replaces nothing with nothing only moves the caret.
  function applyGlossEdit(textarea: HTMLTextAreaElement, edit: TextEdit) {
    textarea.focus();
    if (edit.text || edit.start !== edit.end) {
      textarea.setSelectionRange(edit.start, edit.end);
      const applied = edit.text
        ? document.execCommand("insertText", false, edit.text)
        : document.execCommand("delete");
      if (!applied) {
        // execCommand is deprecated; if a browser drops it, the edit still
        // happens, only without undo.
        textarea.setRangeText(edit.text, edit.start, edit.end);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd);
  }

  function applyGlossInlineMark(textarea: HTMLTextAreaElement, command: string) {
    applyGlossEdit(textarea, glossModel.toggleGlossInlineMark(
      textarea.value, textarea.selectionStart, textarea.selectionEnd, command,
    ));
  }

  // Braces pair up while typing in the same boxes. beforeinput gives the typed
  // character on every keyboard layout, and leaves pasting and IME input alone.
  function handleGlossBraceInput(event: Event) {
    if (!(event instanceof InputEvent)) return;
    const textarea = event.target;
    if (!(textarea instanceof HTMLTextAreaElement) || !textarea.hasAttribute("data-gloss-format") || event.isComposing
      || textarea.selectionStart !== textarea.selectionEnd) {
      return;
    }
    const input = event.inputType === "insertText" ? event.data
      : event.inputType === "deleteContentBackward" ? "Backspace" : "";
    const edit = glossModel.glossBraceEdit(textarea.value, textarea.selectionStart, input ?? "");
    if (edit) {
      event.preventDefault();
      applyGlossEdit(textarea, edit);
    }
  }

  // Ctrl/Cmd+B, I and K format the corpus content box and the new example
  // boxes. K is small caps there instead of the entry search.
  function handleGlossFormatShortcut(event: KeyboardEvent) {
    const textarea = event.target;
    if (!(textarea instanceof HTMLTextAreaElement) || !textarea.hasAttribute("data-gloss-format") || event.isComposing || event.keyCode === 229
      || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
      return false;
    }
    const format = GLOSS_FORMAT_COMMANDS.find(({ key }) => key === event.key.toLocaleLowerCase());
    if (!format) {
      return false;
    }
    event.preventDefault();
    if (!event.repeat) {
      applyGlossInlineMark(textarea, format.command);
    }
    return true;
  }

  // Lower levels align with the \gla items that are not \nogloss, and items
  // beyond the \gla items get columns of their own.
  function corpusGlossColumns(rows: Row[], layout: GlaLayout): Column[] {
    const glaRow = rows.findIndex((row) => row.key === "gla");
    if (glaRow === -1) {
      const count = Math.max(...rows.map(({ tokens }) => tokens.length));
      return Array.from({ length: count }, (_, column) => ({
        cells: rows.map(({ tokens }) => (column < tokens.length ? { value: tokens[column], index: column } : null)),
        breakBefore: false,
        joinBefore: false,
      }));
    }
    const glaCount = rows[glaRow].tokens.length;
    const glossedColumns = Array.from({ length: glaCount }, (_, column) => column)
      .filter((column) => !layout.nogloss.includes(column));
    const extra = Math.max(0, ...rows.map(({ tokens }, index) => (index === glaRow ? 0 : tokens.length - glossedColumns.length)));
    const columns: Column[] = Array.from({ length: glaCount + extra }, (_, column) => ({
      cells: rows.map(() => null),
      breakBefore: layout.breaks.includes(column),
      joinBefore: layout.joins.includes(column),
    }));
    rows.forEach(({ tokens }, rowIndex) => {
      tokens.forEach((token, index) => {
        const column = rowIndex === glaRow
          ? index
          : index < glossedColumns.length ? glossedColumns[index] : glaCount + index - glossedColumns.length;
        columns[column].cells[rowIndex] = { value: token, index };
      });
    });
    return columns;
  }

  // Wrap clusters as words. A plus starts a line, an at-sign joins two
  // columns, and the accessible reading order remains level by level.
  function align(gloss: ParsedGloss["gloss"]) {
    const rows: Row[] = (["gla", "glb", "glc"] as const)
      .filter(key => gloss[key].length)
      .map(key => ({ key, tokens: gloss[key] }));
    const layout = gloss.glaLayout;
    const lines: Column[][][] = [[]];
    if (rows.length <= 1) return { rows, lines };
    corpusGlossColumns(rows, layout).forEach((column) => {
      if (column.breakBefore) {
        lines.push([]);
      }
      const line = lines[lines.length - 1];
      if (column.joinBefore && line.length) {
        line[line.length - 1].push(column);
      } else {
        line.push([column]);
      }
    });
    return { rows, lines };
  }

  return {
    align,
    sourceLines: glossSourceLines,
    issueText: glossIssueText,
    formatCommands: GLOSS_FORMAT_COMMANDS,
    applyInlineMark: applyGlossInlineMark,
    handleBraceInput: handleGlossBraceInput,
    handleFormatShortcut: handleGlossFormatShortcut,
  };
})();
