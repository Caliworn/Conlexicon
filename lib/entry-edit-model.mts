// The form owns its live values. Compare or validate a snapshot only when
// checking for unsaved changes or preparing a submission.
import type { EntryDetail, ExampleWrite, SavedDefinition } from "./api-contract.mts";
import type { DictionarySettings } from "./dictionary-data-model.mts";
import { definitionHasContent } from "./definition-model.mts";
import { normalizeEntryMorphologyState } from "./morphology-model.mts";
import { orderSourceReferences } from "./source-reference-model.mts";
import { effectiveEntryTags, normalizeTagList, parseTagListText } from "./tag-model.mts";

type DraftDefinition = Pick<SavedDefinition, "meaning" | "note" | "tags"> & {
  id?: string;
  examples?: ExampleWrite[];
};

export type EntryDraft = Omit<EntryDetail, "createdAt" | "updatedAt" | "definitions"> & {
  definitions: DraftDefinition[];
};
export type NewEntryDraft = Partial<Omit<EntryDraft, "id">> & { id?: "" };

export interface EditFields {
  full: Omit<EntryDraft, "id">;
  basic: Pick<EntryDraft, "lemma" | "pronunciation" | "tags">;
  definitions: Pick<EntryDraft, "definitions">;
  etymology: Pick<EntryDraft, "etymology">;
  notes: Pick<EntryDraft, "notes">;
  morphology: Pick<EntryDraft, "morphologyMode" | "morphologyTables">;
}

export function createEntryDraft(overrides: NewEntryDraft = {}): EntryDraft & { id: "" } {
  return {
    lemma: "",
    pronunciation: "",
    tags: [],
    definitions: [],
    etymology: { sources: [], description: "" },
    morphologyMode: "auto",
    morphologyTables: [],
    notes: "",
    ...overrides,
    id: "",
  };
}

export interface QuickEntryFields {
  lemma: string;
  pronunciation: string;
  tags: string;
  definitions: { meaning: string; tags: string }[];
}

// Creation and transfer to the full editor interpret the same text.
export function quickEntryDraft(fields: QuickEntryFields) {
  return createEntryDraft({
    lemma: fields.lemma.trim(),
    pronunciation: fields.pronunciation.trim(),
    tags: parseTagListText(fields.tags),
    definitions: fields.definitions
      .map(({ meaning, tags }) => ({ meaning: meaning.trim(), note: "", tags: parseTagListText(tags) }))
      .filter(({ meaning, tags }) => meaning || tags.length),
  });
}

export type EntryRequirement =
  | { field: "lemma"; key: "requiredEntry" }
  | { field: "pronunciation"; key: "requiredPronunciation" }
  | { field: "tags"; key: "requiredTags" }
  | { field: "meaning"; key: "requiredDefinition" };

// The first missing field receives focus. Full and quick entry show all
// messages in the same order. A partial edit only validates its own section.
export function entrySaveRequirements(
  entry: EntryDraft,
  settings: Pick<DictionarySettings, "allowEmptyPronunciation" | "allowEmptyTags" | "allowEmptyDefinitions">,
  section: keyof EditFields = "full",
): EntryRequirement[] {
  const missing: EntryRequirement[] = [];
  if (section === "full" || section === "basic") {
    if (!entry.lemma.trim()) missing.push({ field: "lemma", key: "requiredEntry" });
    if (!settings.allowEmptyPronunciation && !entry.pronunciation.trim()) {
      missing.push({ field: "pronunciation", key: "requiredPronunciation" });
    }
    if (!settings.allowEmptyTags && !effectiveEntryTags(entry).length) {
      missing.push({ field: "tags", key: "requiredTags" });
    }
  }
  if ((section === "full" || section === "definitions") && !settings.allowEmptyDefinitions
    && !entry.definitions.some((definition) => definition.meaning)) {
    missing.push({ field: "meaning", key: "requiredDefinition" });
  }
  return missing;
}

// Build in a fixed order. Only links identify saved examples and bound
// sources; their displayed text can change independently of this edit.
export function entryEditSnapshot(entry: EntryDraft): string {
  const morphology = normalizeEntryMorphologyState(entry);
  return JSON.stringify({
    lemma: entry.lemma.trim(),
    pronunciation: entry.pronunciation.trim(),
    tags: normalizeTagList(entry.tags).sort(),
    definitions: entry.definitions.map((definition) => ({
      id: definition.id ?? "",
      meaning: definition.meaning.trim(),
      note: definition.note.trim(),
      tags: normalizeTagList(definition.tags).sort(),
      examples: (definition.examples ?? []).map((example) => example.itemId !== undefined
        ? { itemId: example.itemId, content: "" }
        : { content: example.content.trim() }),
    })).filter(definitionHasContent),
    etymology: {
      sources: orderSourceReferences(entry.etymology.sources).map((source) => source.entryId
        ? { entryId: source.entryId } : { text: source.text.trim() }),
      description: entry.etymology.description.trim(),
    },
    morphologyMode: morphology.morphologyMode,
    morphologyTables: morphology.morphologyTables.map((table) => ({
      tableId: table.tableId,
      notes: table.notes.trim(),
      // Overrides are keyed by cell, so their order is not an edit.
      overrides: table.overrides.sort((left, right) => (
        left.rowId.localeCompare(right.rowId) || left.columnId.localeCompare(right.columnId)
      )),
    })),
    notes: entry.notes.trim(),
  });
}
