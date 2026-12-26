// A Gloss is a recursive inline language inside rows of aligned tokens.
// Build VNodes so text stays literal even in a malformed imported example.
// Only a marked preview links its tokens to editable source positions.
import { h, type VNode, type FunctionalComponent } from "vue";
import { GlossView } from "../app/components/gloss-view.ts";
import { useWorkbench } from "./application.ts";
import {
  glossInlinePlainText, glossLevelTokens, parseGloss, parseGlossInline,
  type GlossInlineNode, type GlossInlineStyle, type GlossPieceKey,
} from "../lib/gloss-model.mts";
import type { DictionarySettings } from "../lib/dictionary-data-model.mts";

type Run = (VNode | string)[];
type Area = GlossPieceKey | "raw" | "plain";
type Props = { content: string; settings: Pick<DictionarySettings, "glossStyles">; marked?: boolean };

const inlineClasses: Record<GlossInlineStyle, string> = {
  bold: "gloss-inline-bold", italic: "gloss-inline-italic",
  smallCaps: "smallcaps", normal: "gloss-inline-normal",
};
function inline(nodes: GlossInlineNode[]): Run {
  return nodes.map(node => node.type === "text"
    ? node.value : h("span", { class: inlineClasses[node.style] }, inline(node.children)));
}

function position(area: Area, index: number, line = 0) {
  return { "data-gloss-source": area, "data-gloss-index": index, "data-gloss-line": line };
}

// Whitespace between source words matters in marked running text.
function words(text: string, area: Area, line = 0): Run {
  const parts: Run = [];
  let end = 0;
  glossLevelTokens(text).forEach(({ text: word, start }, index) => {
    if (start > end) parts.push(text.slice(end, start));
    parts.push(h("span", position(area, index, line), area === "raw" ? word : inline(parseGlossInline(word))));
    end = start + word.length;
  });
  if (end < text.length) parts.push(text.slice(end));
  return parts;
}

function lines(text: string[], formatted = false) {
  const result: Run = [];
  text.forEach((value, i) => {
    if (i) result.push(h("br"));
    if (formatted) result.push(...inline(parseGlossInline(value)));
    else result.push(value);
  });
  return result;
}

export const GlossText: FunctionalComponent<Props> = ({ content, settings, marked }) => {
  const { tr } = useWorkbench();
  const parsed = parseGloss(content);
  function style(key: GlossPieceKey) {
    const item = settings.glossStyles[key];
    return [
      `gloss-${key}`, `gloss-font-${item.fontFamily}`, `gloss-size-${item.fontSize}`,
      item.bold ? "gloss-is-bold" : "gloss-not-bold", item.italic ? "gloss-is-italic" : "gloss-not-italic",
    ];
  }
  function plain(text: string[], raw: boolean) {
    if (!marked) {
      return h("p", { class: raw ? undefined : style("preamble") }, lines(text, !raw));
    }
    const classes = ["corpus-content", "corpus-content-raw", !raw && text.length ? style("preamble") : ""];
    if (!text.length) return h("span", { class: classes }, tr("corpusItemFallback"));
    return h("span", { class: classes }, text.map((value, line) =>
      h("span", value ? words(value, raw ? "raw" : "plain", line) : "\u00a0")));
  }
  if (parsed.issues.length) {
    const hint = tr("glossShownAsSource").replace("{reason}", GlossView.issueText(parsed.issues[0]));
    return [plain(GlossView.sourceLines(content), true), h("small", { class: "gloss-parse-hint" }, hint)];
  }
  if (parsed.kind !== "gloss") return plain(parsed.plainLines, false);

  const { gloss } = parsed;
  const { rows, lines: groups } = GlossView.align(gloss);
  const output: VNode[] = [];
  function running(key: "preamble" | "ft") {
    const text = gloss[key];
    return marked ? words(text, key) : inline(parseGlossInline(text));
  }
  if (gloss.preamble) {
    output.push(h("span", { class: ["corpus-gloss-group", "corpus-gloss-preamble", style("preamble")] }, running("preamble")));
  }

  type Row = typeof rows[number];
  type Column = typeof groups[number][number][number];
  function token(row: Row, text: string, index: number) {
    const attributes = marked ? position(row.key, index) : {};
    return h("span", { class: style(row.key), ...attributes }, inline(parseGlossInline(text)));
  }
  function column({ cells }: Column) {
    return h("span", { class: "gloss-column" }, cells.map((cell, index) => cell
      ? token(rows[index], cell.value, cell.index)
      : h("span", { class: style(rows[index].key) })));
  }
  if (rows.length === 1) {
    const row = rows[0], layout = row.key === "gla" ? gloss.glaLayout : null;
    const run: Run = [];
    row.tokens.forEach((value, index) => {
      if (index && layout?.breaks.includes(index)) run.push(h("br"));
      else if (index && !layout?.joins.includes(index)) run.push(" ");
      run.push(token(row, value, index));
    });
    output.push(h("span", { class: "corpus-gloss-group" }, [
      h("span", { class: `corpus-gloss-row gloss-${row.key}` }, run),
    ]));
  } else if (rows.length > 1) {
    const levels = rows.map(row => row.tokens.map(value => glossInlinePlainText(value)).filter(Boolean).join(" "));
    output.push(h("span", { class: "corpus-gloss-group aligned" }, [
      h("span", { class: "visually-hidden" }, lines(levels)),
      ...groups.map(clusters => h("span", { class: "gloss-columns", "aria-hidden": "true" },
        clusters.map(cluster => cluster.length > 1
          ? h("span", { class: "gloss-column-cluster" }, cluster.map(column))
          : column(cluster[0])))),
    ]));
  }
  if (gloss.ft) {
    output.push(h("span", { class: "corpus-gloss-group" }, [
      h("span", { class: "corpus-gloss-row gloss-ft" }, [h("span", { class: style("ft") }, running("ft"))]),
    ]));
  }
  return h(marked ? "span" : "div", { class: marked ? "corpus-content" : "gloss-block" },
    output.length ? output : tr("corpusItemFallback"));
};

// Functional components need runtime Boolean casting for a bare "marked".
GlossText.props = { content: { type: String, required: true }, settings: { type: Object, required: true }, marked: Boolean };
GlossText.inheritAttrs = false;
