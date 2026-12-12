// Gloss rendering and input, shared by the corpus page and the entry editor's examples: the
// rendered example (preamble, aligned \gla/\glb/\glc levels, free translation), the corpus
// preview where every item carries its source position, the parse hints, and the format
// buttons, shortcuts and brace pairing of the boxes marked data-gloss-format. The parsing
// itself is lib/gloss-model.js (window.ConlexiconGloss).
import { formatText, t } from "../core/i18n.js";
import { escapeHtml } from "../core/dom.js";

export const GlossView = (() => {
  function glossStyleClassNames(key, settings) {
    const style = settings.glossStyles[key];
    return [
      `gloss-${key}`,
      `gloss-font-${style.fontFamily}`,
      `gloss-size-${style.fontSize}`,
      style.bold ? "gloss-is-bold" : "gloss-not-bold",
      style.italic ? "gloss-is-italic" : "gloss-not-italic",
    ].join(" ");
  }

  const GLOSS_INLINE_STYLE_CLASSES = Object.freeze({
    bold: "gloss-inline-bold",
    italic: "gloss-inline-italic",
    smallCaps: "smallcaps",
    normal: "gloss-inline-normal",
  });

  function renderGlossInlineHtml(value) {
    const render = (nodes) => nodes.map((node) => (
      node.type === "text"
        ? escapeHtml(node.value)
        : `<span class="${GLOSS_INLINE_STYLE_CLASSES[node.style]}">${render(node.children)}</span>`
    )).join("");
    return render(window.ConlexiconGloss.parseGlossInline(value));
  }

  function glossSourceLines(content) {
    return String(content || "").split(/\r?\n/);
  }

  function glossIssueText(issue) {
    if (issue.code === "duplicate_level") {
      const level = issue.level === "preamble" ? "glpreamble" : issue.level;
      return formatText("glossIssueDuplicateLevel", { line: issue.line, level: `\\${level}` });
    }
    return formatText("glossIssueStrayLine", { line: issue.line });
  }

  // Content the parser cannot fully read is shown as written, with the first
  // reason, so no part of it disappears from the rendering.
  function glossParseHintHtml(issues) {
    return `<small class="gloss-parse-hint">${escapeHtml(formatText("glossShownAsSource", { reason: glossIssueText(issues[0]) }))}</small>`;
  }

  function renderExampleHtml(example, settings) {
    const parsed = window.ConlexiconGloss.parseGloss(example);
    if (parsed.issues.length) {
      return `<p>${glossSourceLines(example).map(escapeHtml).join("<br>")}</p>${glossParseHintHtml(parsed.issues)}`;
    }
    if (parsed.kind !== "gloss") {
      return `<p class="${glossStyleClassNames("preamble", settings)}">${parsed.plainLines.map(renderGlossInlineHtml).join("<br>")}</p>`;
    }
    return `<div class="gloss-block">${renderGlossBodyHtml(parsed.gloss, settings)}</div>`;
  }

  const GLOSS_FORMAT_COMMANDS = Object.freeze([
    { command: "textbf", key: "b", label: "glossFormatBold", glyph: '<b aria-hidden="true">B</b>' },
    { command: "textit", key: "i", label: "glossFormatItalic", glyph: '<i aria-hidden="true">I</i>' },
    { command: "textsc", key: "k", label: "glossFormatSmallCaps", glyph: '<span class="gloss-format-small-caps" aria-hidden="true">Sc</span>' },
  ]);

  function glossFormatToolsHtml() {
    return `
      <div class="gloss-format-tools" role="toolbar" data-i18n-aria-label="glossFormatTools" aria-label="${escapeHtml(t("glossFormatTools"))}">
        ${GLOSS_FORMAT_COMMANDS.map(({ command, key, label, glyph }) => `
          <button class="secondary-button gloss-format-button" data-control-tone="neutral" type="button" data-gloss-command="${command}" aria-keyshortcuts="Control+${key.toUpperCase()} Meta+${key.toUpperCase()}" data-app-tooltip="always" data-app-tooltip-label="${escapeHtml(`${t(label)}  Ctrl ${key.toUpperCase()}`)}" data-i18n-aria-label="${label}" aria-label="${escapeHtml(t(label))}">${glyph}</button>
        `).join("")}
      </div>
    `;
  }

  // The edit goes through execCommand so that it joins the box's undo history
  // and fires input like typing does; assigning the value would do neither.
  // An edit that replaces nothing with nothing only moves the caret.
  function applyGlossEdit(textarea, edit) {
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

  function applyGlossInlineMark(textarea, command) {
    applyGlossEdit(textarea, window.ConlexiconGloss.toggleGlossInlineMark(
      textarea.value, textarea.selectionStart, textarea.selectionEnd, command,
    ));
  }

  // Braces pair up while typing in the same boxes. beforeinput gives the typed
  // character on every keyboard layout, and leaves pasting and IME input alone.
  function handleGlossBraceInput(event) {
    const textarea = event.target;
    if (!textarea.matches?.("textarea[data-gloss-format]") || event.isComposing
      || textarea.selectionStart !== textarea.selectionEnd) {
      return;
    }
    const input = event.inputType === "insertText" ? event.data
      : event.inputType === "deleteContentBackward" ? "Backspace" : "";
    const edit = window.ConlexiconGloss.glossBraceEdit(textarea.value, textarea.selectionStart, input);
    if (edit) {
      event.preventDefault();
      applyGlossEdit(textarea, edit);
    }
  }

  // Ctrl/Cmd+B, I and K format the corpus content box and the new example
  // boxes. K is small caps there instead of the entry search.
  function handleGlossFormatShortcut(event) {
    const textarea = event.target;
    if (!textarea.matches?.("textarea[data-gloss-format]") || event.isComposing || event.keyCode === 229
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

  // Whatever the content has is shown: the preamble, then \gla, \glb and \glc
  // aligned item by item, then the free translation.
  // With `marked`, as in the corpus preview, every item and word carries where it
  // comes from, so Ctrl/Cmd+click can find it in the content box.
  function renderGlossBodyHtml(gloss, settings, { marked = false } = {}) {
    const rows = ["gla", "glb", "glc"]
      .filter((key) => gloss[key].length)
      .map((key) => ({ key, tokens: gloss[key] }));
    const output = [];
    if (gloss.preamble) {
      output.push(renderCorpusGlossPreamble(gloss.preamble, settings, marked));
    }
    if (rows.length) {
      output.push(renderCorpusGlossRowGroup(rows, settings, gloss.glaLayout, marked));
    }
    if (gloss.ft) {
      output.push(`<span class="corpus-gloss-group"><span class="corpus-gloss-row gloss-ft">${marked
        ? `<span class="${glossStyleClassNames("ft", settings)}">${glossMarkedWordsHtml(gloss.ft, "ft")}</span>`
        : renderCorpusGlossToken("ft", gloss.ft, settings)}</span></span>`);
    }
    return output.join("") || escapeHtml(t("corpusItemFallback"));
  }

  function renderCorpusGlossPreamble(preamble, settings, marked) {
    return `<span class="corpus-gloss-group corpus-gloss-preamble ${glossStyleClassNames("preamble", settings)}">${marked ? glossMarkedWordsHtml(preamble, "preamble") : renderGlossInlineHtml(preamble)}</span>`;
  }

  function glossSourceAttributes(area, index, line = 0) {
    return ` data-gloss-source="${area}" data-gloss-index="${index}" data-gloss-line="${line}"`;
  }

  // Running text word by word; the spaces between words stay as written, so it
  // looks the same as the text rendered in one piece.
  function glossMarkedWordsHtml(text, area, line = 0, renderWord = renderGlossInlineHtml) {
    let end = 0;
    const words = window.ConlexiconGloss.glossLevelTokens(text).map(({ text: word, start }, index) => {
      const gap = escapeHtml(text.slice(end, start));
      end = start + word.length;
      return `${gap}<span${glossSourceAttributes(area, index, line)}>${renderWord(word)}</span>`;
    });
    return words.join("") + escapeHtml(text.slice(end));
  }

  // A lone \gla row keeps its layout as text: + breaks the line and @ joins
  // two items.
  function renderUnalignedGlossRow(row, settings, layout, marked) {
    const glaLayout = row.key === "gla" ? layout : null;
    return row.tokens.map((value, index) => {
      const separator = index === 0
        ? ""
        : glaLayout?.breaks.includes(index) ? "<br>" : glaLayout?.joins.includes(index) ? "" : " ";
      return separator + renderCorpusGlossToken(row.key, value, settings, marked ? glossSourceAttributes(row.key, index) : "");
    }).join("");
  }

  // Lower levels align with the \gla items that are not \nogloss, and items
  // beyond the \gla items get columns of their own.
  function corpusGlossColumns(rows, layout) {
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
    const columns = Array.from({ length: glaCount + extra }, (_, column) => ({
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

  function renderCorpusGlossRowGroup(rows, settings, layout, marked) {
    if (rows.length === 1) {
      return `
        <span class="corpus-gloss-group">
          <span class="corpus-gloss-row gloss-${rows[0].key}">${renderUnalignedGlossRow(rows[0], settings, layout, marked)}</span>
        </span>
      `;
    }
    // Each aligned item is a column holding its levels, and the columns wrap
    // like words: + starts a new line, and columns joined by @ stay together
    // without a gap. Read column by column the levels would interleave, so
    // assistive technology gets the levels line by line instead.
    const rowText = rows.map(({ tokens }) => tokens
      .map((value) => window.ConlexiconGloss.glossInlinePlainText(value))
      .filter(Boolean)
      .join(" "));
    const renderColumn = ({ cells }) => `<span class="gloss-column">${cells.map((cell, rowIndex) => (
      cell === null
        ? `<span class="${glossStyleClassNames(rows[rowIndex].key, settings)}"></span>`
        : renderCorpusGlossToken(rows[rowIndex].key, cell.value, settings, marked ? glossSourceAttributes(rows[rowIndex].key, cell.index) : "")
    )).join("")}</span>`;
    // Lines split at each +, and each line holds clusters of columns joined by @.
    const lines = [[]];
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
    return `
      <span class="corpus-gloss-group aligned">
        <span class="visually-hidden">${rowText.map(escapeHtml).join("<br>")}</span>
        ${lines.map((clusters) => `<span class="gloss-columns" aria-hidden="true">${clusters.map((columns) => (
          columns.length > 1
            ? `<span class="gloss-column-cluster">${columns.map(renderColumn).join("")}</span>`
            : renderColumn(columns[0])
        )).join("")}</span>`).join("")}
      </span>
    `;
  }

  function renderCorpusGlossToken(key, value, settings, attributes = "") {
    return `<span class="${glossStyleClassNames(key, settings)}"${attributes}>${renderGlossInlineHtml(value)}</span>`;
  }

  return {
    styleClassNames: glossStyleClassNames,
    inlineHtml: renderGlossInlineHtml,
    sourceLines: glossSourceLines,
    issueText: glossIssueText,
    parseHintHtml: glossParseHintHtml,
    exampleHtml: renderExampleHtml,
    bodyHtml: renderGlossBodyHtml,
    markedWordsHtml: glossMarkedWordsHtml,
    formatToolsHtml: glossFormatToolsHtml,
    applyInlineMark: applyGlossInlineMark,
    handleBraceInput: handleGlossBraceInput,
    handleFormatShortcut: handleGlossFormatShortcut,
  };
})();
