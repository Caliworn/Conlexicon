import type { EntryHint } from "./tooltips.ts";
import type { Highlight } from "./highlights.ts";
import type { EntryDetail, EntryRelations, EntrySummary } from "../lib/api-contract.mts";
import * as tags from "../lib/tag-model.mts";
import { formatText, t } from "../app/core/i18n.js";
import type { createSources } from "./sources.ts";
import type { DetailTag, Related } from "./editor.ts";

interface DetailContext {
  sources: Pick<ReturnType<typeof createSources>, "homographDetail">;
  tagRegistry(): tags.TagRegistryEntry[];
  activeTagDisplayIdentity(tag: string): tags.DisplayIdentity;
  tagIdentityText(tag: tags.DisplayIdentity): string;
  tagIsRedHighlighted(tag: string): boolean;
  highlightSearchText(text: string, fuzzy: boolean): Highlight;
  entrySearchQueryOptions(): { fields: ReadonlySet<string>; fuzzyFields: ReadonlySet<string> };
  entrySummaryHint(summary: EntrySummary): EntryHint;
  entryPartText(summary: EntrySummary): string;
}
const stateKeys: Record<string, string> = {
  definition: "tagStateDefinition", repeatsDefinition: "tagStateRepeatsDefinition",
  repeatsEntry: "tagStateRepeatsEntry", mixedPart: "tagStateMixedPart",
};

export function describeEntry(entry: EntryDetail, context: DetailContext) {
  const registry = context.tagRegistry();
  const { fields, fuzzyFields } = context.entrySearchQueryOptions();
  function chip(value: string, state: string, highlight = false): DetailTag {
    const identity = context.activeTagDisplayIdentity(value);
    const text = context.tagIdentityText(identity);
    const hint = stateKeys[state] ? t(stateKeys[state]) : "";
    return {
      value, state, hint, label: identity.label, raw: identity.rawLabel,
      aria: hint ? formatText("tagWithSource", { tag: text, source: hint }) : text,
      part: tags.tagIsPart(value, registry), red: context.tagIsRedHighlighted(value),
      highlighted: highlight ? context.highlightSearchText(identity.label, fuzzyFields.has("tags")) : "",
    };
  }
  const layers = tags.definitionTagLayerStates({
    tags: entry.tags, definitions: entry.definitions.map(row => ({ tags: tags.arrangeTags(row.tags, registry) })),
  }, registry);
  const own = new Set(entry.tags);
  const inherited = new Map(layers.flatMap(layer => layer.tags.map(({ tag, state }) => [tag, state] as const)));
  const header = tags.effectiveEntryTags(entry, registry).map(tag => chip(tag,
    !inherited.has(tag) ? "" : own.has(tag) ? "repeatsDefinition" : inherited.get(tag) || "definition"));
  const visible = entry.definitions.map((row, i) => ({
    ...row,
    tags: layers[i].tags.map(({ tag, state }) => chip(tag, state === "duplicate" ? "repeatsEntry" : state, fields.has("tags"))),
  })).filter(row => row.meaning || row.examples.length || row.note || row.tags.length);
  return { entry, parts: header.filter(tag => tag.part), tags: header.filter(tag => !tag.part), visible };
}

export function sourceLinks(entry: EntryDetail, relation: EntryRelations | undefined, context: DetailContext): Related[] {
  if (!relation) return entry.etymology.sources.map(({ text }) => ({
    id: "", lemma: text, label: text, detail: "", tooltip: null,
  }));
  return relation.sources.map(row => {
    const { matchedEntry: summary, matchedEntryId: id } = row;
    const lemma = row.matchedLemma || row.sourceText;
    const peers = relation.sources.filter(peer => peer !== row && peer.matchedLemma === row.matchedLemma)
      .map(peer => peer.matchedEntry).filter(summary => summary != null);
    const detail = context.sources.homographDetail(summary, peers);
    return {
      id, lemma, detail: detail?.visible ?? "",
      label: id ? [lemma, detail?.spoken].filter(Boolean).join(" ") : formatText("createSourceEntry", { source: lemma }),
      tooltip: summary ? context.entrySummaryHint(summary) : null,
    };
  });
}
export function derivedLinks(entries: EntrySummary[], context: DetailContext): Related[] {
  return entries.map(row => {
    const detail = context.entryPartText(row);
    return {
      id: row.id, lemma: row.lemma, detail, label: [row.lemma, detail].filter(Boolean).join(" "),
      tooltip: context.entrySummaryHint(row),
    };
  });
}
