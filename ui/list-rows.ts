import type { ChipHint, TagHint } from "./tooltips.ts";
import type { EntryConditions } from "../app/workspace/entry-conditions.ts";
import type { ListEntry } from "../app/workspace/entry-query-api.ts";
import type { QualityIssue, RootGroup } from "../lib/api-contract.mts";
import type { DictionarySettings } from "../lib/dictionary-data-model.mts";
import { entrySearchValueRecords, textMatches, type SearchDictionary } from "../lib/entry-search-model.mts";
import { aText, t } from "../app/core/i18n.ts";
import { highlight, type Highlight } from "./highlights.ts";
import { createViewport } from "./virtual.ts";

interface EntryListContext {
  entryConditions: EntryConditions;
  activeDictionary(): SearchDictionary;
  dictionarySettings(): DictionarySettings;
  estimatedHeight(): number;
  rootSearchExpandsGroups(): boolean;
  entryOwnPartText(entry: ListEntry, dictionary: undefined, options: { raw: boolean }): string;
  entryDefinitionSummaryItems(entry: ListEntry): { number: number; meaning: string; parts: string[] }[];
  definitionSummaryPartsText(parts: string[], rawParts: boolean): string;
  entryListChips(entry: ListEntry): {
    visible: { index: number; tag: string; label: string; rawLabel?: string; text: string; classes: string; tooltip: TagHint }[];
    hiddenTagTitle: string; hiddenHints: ChipHint | null;
  };
  qualityIssueText(issue: QualityIssue): { title: string; detail: string };
  qualityIssueModuleLabel(name: string): string;
  qualityIssueSeverityLabel(name: string): string;
}

type Row =
  | { kind: "entry"; entry: ListEntry; qualityIssues?: QualityIssue[] }
  | { kind: "window-placeholder" | "derived-placeholder"; estimatedHeight: number; status: string }
  | { kind: "derived"; entry: ListEntry; rootId: string; first: boolean; last: boolean }
  | { kind: "root"; group: RootGroup; expanded: boolean };

const snippetLabels: Record<string, string> = {
  definitions: "meaning", examples: "example", notes: "entryNotes",
  etymology: "etymology", morphology: "morphologyDisplay",
};
const labelOrder = Object.keys(snippetLabels);
export interface Snippet { label: string; text: Highlight }
function snippets(context: EntryListContext, entry: ListEntry, mark: (field: string, value: string) => Highlight): Snippet[] {
  const conditions = context.entryConditions;
  if (!conditions.normalizedText()) return [];
  const { fields, fuzzyFields, normalizeText } = conditions.options();
  const first = entry.definitionPreviews.findIndex(item => item.meaning.trim());
  const hits = entry.searchHits ?? entrySearchValueRecords(entry, context.activeDictionary(), { fields, normalizeText })
    .filter(({ field, value }) => textMatches(value, conditions.text(), { fuzzy: fuzzyFields.has(field), normalizeText }));
  return hits.filter(hit => Object.hasOwn(snippetLabels, hit.field)
      && (hit.field !== "definitions" || hit.sourcePosition !== first))
    .sort((a, b) => labelOrder.indexOf(a.field) - labelOrder.indexOf(b.field))
    .slice(0, 2)
    .map(({ field, sourcePosition, sourceType, value }) => {
      let label = t(snippetLabels[field]);
      if (field === "notes") {
        if (sourceType === "definition") label = t("definitionNote");
        if (sourceType === "morphologyTable") label = t("morphologyTableNote");
      } else if (field === "definitions") {
        label += aText("", " ") + String(sourcePosition + 1);
      }
      const text = value.replace(/\s+/g, " ").trim();
      return { label, text: mark(field, text.length > 72 ? text.slice(0, 69) + "..." : text) };
    });
}

function card(context: EntryListContext, entry: ListEntry, derived = false, issues: QualityIssue[] = []) {
  const settings = context.dictionarySettings();
  const raw = settings.entryListRawPartDisplay;
  const { entryConditions } = context;
  const options = entryConditions.options();
  const query = entryConditions.normalizedText();
  function mark(field: string, text: string) {
    return settings.searchHighlight && options.fields.has(field)
      ? highlight(text, query, options, options.fuzzyFields.has(field))
      : text;
  }
  const parts = context.entryOwnPartText(entry, undefined, { raw });
  const pronunciation = !derived || (query && options.fields.has("pronunciation")) ? entry.pronunciation : "";
  const subtitle = [mark("pronunciation", pronunciation), mark("tags", parts)].filter(Boolean);
  const meanings = context.entryDefinitionSummaryItems(entry).map(item => ({
    number: item.number, parts: context.definitionSummaryPartsText(item.parts, raw), text: mark("definitions", item.meaning),
  }));
  const hints = snippets(context, entry, mark);
  const tags = derived ? null : context.entryListChips(entry);
  const chips = tags?.visible.map(chip => ({ ...chip, label: mark("tags", chip.label) })) ?? [];
  const badges = issues.map(issue => ({
    ...context.qualityIssueText(issue), id: issue.id, severity: issue.severity,
    info: context.qualityIssueSeverityLabel(issue.severity) + " · " + context.qualityIssueModuleLabel(issue.module),
  }));
  const compact = !meanings.length && !hints.length;
  const footer = Boolean(badges.length || chips.length || tags?.hiddenTagTitle);
  return {
    entry, lemma: mark("lemma", entry.lemma), subtitle, meanings, hints, chips, badges,
    hiddenTitle: tags?.hiddenTagTitle, hiddenTooltip: tags?.hiddenHints,
    filterByTag: settings.entryListTagFiltering, compact, footer, issuesLabel: aText("质量问题", "Quality issues"),
  };
}
export type Card = ReturnType<typeof card>;

function project(context: EntryListContext, row: Row) {
  switch (row.kind) {
    case "derived-placeholder":
      return {
        kind: row.kind, height: Math.max(32, row.estimatedHeight - 12),
        status: row.status === "error" ? aText("无法加载衍生词条", "Could not load derived entries") : aText("加载中", "Loading"),
      };
    case "window-placeholder":
      return {
        kind: row.kind, height: Math.max(row.estimatedHeight || 0, context.estimatedHeight()),
        status: row.status === "loading" ? aText("加载中", "Loading") : "",
      };
    case "root": {
      const { group, expanded } = row;
      const count = group.derivedCount.toLocaleString();
      const noun = group.derivedCount === 1 ? "entry" : "entries";
      return {
        kind: row.kind, group, expanded, count, card: card(context, group.root),
        disabled: context.rootSearchExpandsGroups() && group.matchedDerivedCount > 0,
        label: expanded
          ? aText(`收起 ${count} 个衍生词`, `Collapse ${count} derived ${noun}`)
          : aText(`展开 ${count} 个衍生词`, `Expand ${count} derived ${noun}`),
      };
    }
    case "derived": return { ...row, card: card(context, row.entry, true) };
    case "entry": return { kind: row.kind, card: card(context, row.entry, false, row.qualityIssues) };
  }
}

export function createEntryList() {
  let context: EntryListContext;
  return {
    ...createViewport<ReturnType<typeof project>>(),
    init(value: EntryListContext) { context = value; },
    project(row: Row) { return project(context, row); },
    highlight(text: string, fuzzy: boolean) {
      const { entryConditions } = context;
      return context.dictionarySettings().searchHighlight
        ? highlight(text, entryConditions.normalizedText(), entryConditions.options(), fuzzy) : text;
    },
  };
}

export type CorpusRow =
  | { kind: "group"; name: string; label: string; menu: string; collapsed: boolean; count: number }
  | { kind: "placeholder" }
  | { kind: "item"; id: string; selected: boolean; draggable: boolean; dragging: boolean;
      label: string; issue: boolean; links: number; linkLabel: string };
