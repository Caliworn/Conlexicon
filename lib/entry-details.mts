// Assemble complete entries from the ordered SQLite projections. A batch
// selects each entry once. Its dependent rows refer to that batch, and the
// repository collects definitions and tables before their children.
import type { ApiResponse, EntrySummary, EntryWriteResponse, SavedDefinition } from "./api-contract.mts";
import type { EntryMorphologyTable, MorphologyMode, MorphologyOverride } from "./morphology-model.mts";
import { effectiveEntryTags, entryParts, type TagRegistryEntry } from "./tag-model.mts";

type Detail = ApiResponse<"GET /api/dictionaries/:id/entries/:entryId">;

interface EntryRow {
  id: string;
  lemma: string;
  pronunciation: string | null;
  etymologyDescription: string | null;
  notes: string | null;
  morphologyMode: MorphologyMode;
  createdAt: string | null;
  updatedAt: string | null;
}

interface DefinitionRow {
  id: string;
  entryId: string;
  meaning: string | null;
  notes: string | null;
}

interface TableRow {
  entryId: string;
  tableId: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export function collectEntryDetails(rows: readonly EntryRow[]) {
  const entries = rows.map((row): Detail => ({
    id: row.id,
    lemma: row.lemma,
    pronunciation: row.pronunciation || "",
    tags: [],
    definitions: [],
    etymology: { sources: [], description: row.etymologyDescription || "" },
    notes: row.notes || "",
    morphologyMode: row.morphologyMode,
    morphologyTables: [],
    createdAt: row.createdAt || "",
    updatedAt: row.updatedAt || "",
  }));
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const definitions = new Map<string, SavedDefinition>();
  const tables = new Map<string, Map<string, EntryMorphologyTable>>();
  return {
    entries,
    definition(row: DefinitionRow) {
      const definition: SavedDefinition = {
        id: row.id, meaning: row.meaning || "", note: row.notes || "", tags: [], examples: [],
      };
      byId.get(row.entryId)!.definitions.push(definition);
      definitions.set(row.id, definition);
    },
    definitionTag(row: { definitionId: string; tag: string }) {
      definitions.get(row.definitionId)!.tags.push(row.tag);
    },
    example(row: { definitionId: string; itemId: string; content: string }) {
      definitions.get(row.definitionId)!.examples.push({ itemId: row.itemId, content: row.content });
    },
    tag(row: { entryId: string; tag: string }) {
      if (row.tag) byId.get(row.entryId)!.tags.push(row.tag);
    },
    source(row: { entryId: string; targetEntryId: string | null; sourceText: string }) {
      byId.get(row.entryId)!.etymology.sources.push({ entryId: row.targetEntryId || "", text: row.sourceText });
    },
    table({ entryId, tableId, notes, createdAt, updatedAt }: TableRow) {
      const table: EntryMorphologyTable = { tableId, notes, createdAt, updatedAt, overrides: [] };
      byId.get(entryId)!.morphologyTables.push(table);
      if (!tables.has(entryId)) tables.set(entryId, new Map());
      tables.get(entryId)!.set(tableId, table);
    },
    override(row: { entryId: string; tableId: string } & MorphologyOverride) {
      const { rowId, columnId, kind } = row;
      const table = tables.get(row.entryId)!.get(row.tableId)!;
      table.overrides.push(kind === "form" ? { rowId, columnId, kind, value: row.value } : { rowId, columnId, kind });
    },
  };
}

// List queries supply SQLite projections with positions. Relations supply
// complete entries whose definitions are already in the saved order.
type SummaryInput = Pick<EntryRow, "id" | "lemma" | "pronunciation" | "createdAt" | "updatedAt"> & {
  tags: string[];
  definitions: (Pick<DefinitionRow, "id" | "meaning"> & { position?: number; tags: string[] })[];
};
type SummaryContext = { tagRegistry: readonly TagRegistryEntry[] };
type Relations = ApiResponse<"GET /api/dictionaries/:id/entry-relations/:entryId">;

export function entrySummary(entry: SummaryInput, { tagRegistry }: SummaryContext): EntrySummary {
  const effectiveTags = effectiveEntryTags(entry);
  return {
    id: entry.id,
    lemma: entry.lemma,
    pronunciation: entry.pronunciation || "",
    tags: entry.tags,
    effectiveTags,
    definitionPreviews: entry.definitions.map((definition, index) => ({
      id: definition.id,
      position: definition.position ?? index,
      meaning: definition.meaning || "",
      parts: entryParts({ tags: definition.tags }, tagRegistry),
    })),
    createdAt: entry.createdAt || "",
    updatedAt: entry.updatedAt || "",
    parts: entryParts({ tags: effectiveTags }, tagRegistry),
  };
}

export function entryRelationSource(
  source: { sourceText: string; targetEntryId: string | null },
  matched: Detail | null,
  dictionary: SummaryContext,
): Relations["sources"][number] {
  return {
    sourceText: matched?.lemma || source.sourceText,
    targetEntryId: source.targetEntryId || "",
    matchedEntryId: matched?.id || "",
    matchedLemma: matched?.lemma || "",
    matchedEntry: matched ? entrySummary(matched, dictionary) : null,
  };
}

export function entryRelations(
  entryId: string, sources: Relations["sources"], derived: readonly Detail[], dictionary: SummaryContext,
): Relations {
  return { entryId, sources, derivedEntries: derived.map((entry) => entrySummary(entry, dictionary)) };
}

export function entrySummaryCounts(row: { entryCount: number; derivedCount: number }): EntryWriteResponse["summary"] {
  // Sources reference entries with ON DELETE CASCADE, so derived entries are a subset.
  return { entryCount: row.entryCount, rootCount: row.entryCount - row.derivedCount };
}
