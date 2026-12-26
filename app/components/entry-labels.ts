// Text projections shared by the virtual list, source picker, hover cards,
// lexical network, corpus links and quick entry. No extra copy of a registry.
import type { DictionaryWorkspace, EntryDetail, EntrySummary, SavedDefinition, TagRegistryRow } from "../../lib/api-contract.mts";
import type { DictionarySettings } from "../../lib/dictionary-data-model.mts";
import { normalizeDictionarySettings } from "../../lib/dictionary-data-model.mts";
import * as tags from "../../lib/tag-model.mts";

type Entry = EntrySummary | EntryDetail;
type Tagged = tags.TaggedEntry & { effectiveTags?: string[] };
type Definition = SavedDefinition | Pick<EntrySummary["definitionPreviews"][number], "parts">;
type Dictionary = DictionaryWorkspace | null;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function tagIdentityText({ label, rawLabel }: tags.DisplayIdentity) {
  return rawLabel ? `${label} (${rawLabel})` : label;
}

function entryDefinitionItems(entry: Entry) {
  return "definitions" in entry ? entry.definitions : entry.definitionPreviews;
}

function create(activeDictionary: () => Dictionary) {
  let defaults: DictionarySettings | undefined;
  const empty: TagRegistryRow[] = [];
  // Registry arrays are immutable snapshots. Keep a compact identity for
  // measurement keys without repeating every tag in thousands of strings.
  const signatures = new WeakMap<TagRegistryRow[], number>();
  let lastSignature = 0;

  function dictionarySettings(dictionary = activeDictionary()) {
    if (dictionary?.settings) return dictionary.settings;
    return defaults ??= deepFreeze(normalizeDictionarySettings());
  }

  function serializeTagList(values: string[]) {
    return tags.serializeTagList(values, dictionarySettings().tagListSeparatorStyle);
  }

  function tagRegistry(dictionary = activeDictionary()) {
    return dictionary?.tagRegistry ?? empty;
  }
  function tagRegistrySignature(dictionary = activeDictionary()) {
    const registry = tagRegistry(dictionary);
    let value = signatures.get(registry);
    if (!value) {
      value = ++lastSignature;
      signatures.set(registry, value);
    }
    return value;
  }
  const arrangedTags = (values: string[], dictionary = activeDictionary()) => tags.arrangeTags(values, tagRegistry(dictionary));
  const tagIsPart = (tag: string, dictionary = activeDictionary()) => tags.tagIsPart(tag, tagRegistry(dictionary));
  const tagIsRedHighlighted = (tag: string, dictionary = activeDictionary()) => tags.tagColor(tag, tagRegistry(dictionary)) === "red";

  function activeTagDisplayIdentity(value: string, dictionary = activeDictionary()) {
    const registry = tagRegistry(dictionary);
    const rank = tags.tagRegistryIndex(registry).get(value)?.rank;
    const row = rank === undefined ? undefined : registry[rank];
    return tags.displayIdentity(value, row?.displayLabel, row?.displayAmbiguous);
  }

  // Summaries carry effective tags. Full entries have all their definitions.
  function entryEffectiveTags(entry: Tagged, dictionary = activeDictionary()) {
    return arrangedTags(entry.effectiveTags ?? tags.effectiveEntryTags(entry), dictionary);
  }
  function entryParts(entry: Tagged, dictionary = activeDictionary()) {
    return tags.entryParts({ tags: entryEffectiveTags(entry, dictionary) }, tagRegistry(dictionary));
  }
  function partLabelText(part: string, raw = false, dictionary = activeDictionary()) {
    return raw ? part : tagIdentityText(activeTagDisplayIdentity(part, dictionary));
  }
  function entryPartText(entry: Tagged, dictionary = activeDictionary(), { raw = false } = {}) {
    return entryParts(entry, dictionary).map(part => partLabelText(part, raw, dictionary)).join(", ");
  }
  function entryOwnPartText(entry: Tagged, dictionary = activeDictionary(), options?: { raw: boolean }) {
    return entryPartText({ tags: entry.tags }, dictionary, options);
  }
  function definitionOwnParts(row: Definition, dictionary = activeDictionary()) {
    return "parts" in row ? arrangedTags(row.parts, dictionary) : entryParts({ tags: row.tags }, dictionary);
  }

  // Number only non-empty meanings. Definition-level parts belong next to
  // each meaning and never get repeated on the entry's own header.
  function entryDefinitionSummaryItems(entry: Entry, dictionary = activeDictionary()) {
    const items = entryDefinitionItems(entry)
      .map(row => ({ meaning: row.meaning.trim(), row }))
      .filter(item => item.meaning);
    return items.map(({ meaning, row }, index) => ({
      meaning, number: items.length > 1 ? index + 1 : 0, parts: definitionOwnParts(row, dictionary),
    }));
  }
  function definitionSummaryPartsText(parts: string[], raw = false) {
    return parts.map(part => partLabelText(part, raw)).join("/");
  }
  function entrySummaryHint(entry: Entry) {
    const raw = dictionarySettings().entryHoverCardRawTagDisplay;
    return {
      kind: "entry" as const, lemma: entry.lemma, pronunciation: entry.pronunciation,
      parts: entryOwnPartText(entry, undefined, { raw }),
      meanings: entryDefinitionSummaryItems(entry).map(({ number, parts, meaning }) => ({
        number, meaning, parts: definitionSummaryPartsText(parts, raw),
      })),
    };
  }
  function tagHint(raw: string, classes: string) {
    return { kind: "tag" as const, raw, classes, replacement: tags.displayTag(raw, tagRegistry()) };
  }
  function entryListChips(entry: Entry) {
    const options = dictionarySettings();
    const available = entryEffectiveTags(entry)
      .map((tag, index) => ({ tag, index }))
      .filter(({ tag }) => options.entryListTagsIncludeParts || !tagIsPart(tag));
    const limit = options.entryListTagDisplayLimit;
    const count = available.length > limit ? Math.max(1, limit - 1) : limit;
    const projected = available.map(({ tag, index }) => {
      const identity = options.entryListRawTagDisplay ? tags.displayIdentity(tag, tag) : activeTagDisplayIdentity(tag);
      const classes = ["chip", tagIsPart(tag) && "part-chip", tagIsRedHighlighted(tag) && "highlight-tag"].filter(Boolean).join(" ");
      return { index, tag, ...identity, classes, text: tagIdentityText(identity) };
    });
    const hidden = projected.slice(count);
    return {
      visible: projected.slice(0, count).map(chip => ({ ...chip, tooltip: tagHint(chip.tag, chip.classes) })),
      hiddenTagTitle: hidden.map(chip => chip.text).join(", "),
      hiddenHints: hidden.length ? { kind: "chips" as const, chips: hidden } : null,
    };
  }
  return {
    activeTagDisplayIdentity, arrangedTags, definitionOwnParts, definitionSummaryPartsText, dictionarySettings,
    entryDefinitionItems, entryDefinitionSummaryItems, entryEffectiveTags, entryListChips, entryOwnPartText,
    entryPartText, entrySummaryHint, serializeTagList, tagHint, tagIdentityText, tagIsPart, tagIsRedHighlighted,
    tagRegistry, tagRegistrySignature,
  };
}

export const EntryLabels = { create };
