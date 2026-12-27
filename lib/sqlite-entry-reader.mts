import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { EntrySummary } from "./api-contract.mts";
import { collectEntryDetails, entrySummary, type EntryRow, type SummaryInput } from "./entry-details.mts";
import { sqlOrderClause } from "./repository-query.mts";
import { chunkArray, select, sqlPlaceholders } from "./sqlite-select.mts";
import type { TagRegistryEntry } from "./tag-model.mts";

export type EntrySummaryRow = Pick<EntryRow, "id" | "lemma" | "pronunciation" | "createdAt" | "updatedAt">;
type DefinitionSummary = SummaryInput["definitions"][number];
type TagRow = { entryId: string; tag: string };
type DefinitionTagRow = { definitionId: string; tag: string };

export const ENTRY_SUMMARY_COLUMNS = `
  e.id, e.lemma, e.pronunciation, e.created_at AS createdAt, e.updated_at AS updatedAt
`;
export const ENTRY_DETAIL_COLUMNS = `
  ${ENTRY_SUMMARY_COLUMNS}, e.position, e.notes, e.etymology_description AS etymologyDescription,
  e.morphology_mode AS morphologyMode
`;

// Definition tags of a set of entries, in definition order, then canonical tag order.
const DEFINITION_TAGS_BY_ENTRY_SQL = (placeholders: string) => `
  SELECT tags.definition_id AS definitionId, tags.tag
  FROM definition_tags tags
  JOIN definitions definition ON definition.id = tags.definition_id
  WHERE tags.entry_id IN (${placeholders})
  ORDER BY tags.entry_id ASC, definition.position ASC, tags.tag ASC
`;
const DEFINITION_EXAMPLES_BY_ENTRY_SQL = (placeholders: string) => `
  SELECT examples.definition_id AS definitionId, examples.item_id AS itemId, item.content
  FROM definition_examples examples
  JOIN corpus_items item ON item.id = examples.item_id
  WHERE examples.entry_id IN (${placeholders})
  ORDER BY examples.entry_id ASC, examples.definition_id ASC, examples.position ASC
`;
const ENTRY_TAGS_SQL = (placeholders: string) => `
  SELECT entry_id AS entryId, tag
  FROM entry_tags
  WHERE entry_id IN (${placeholders})
  ORDER BY entry_id ASC, tag ASC
`;

// Each batch has its own placeholders. Fetch a parent before its tags,
// examples or overrides. All SELECTs run synchronously on the same connection.
function batchReader(db: DatabaseSync, ids: string[]) {
  const batches = chunkArray(ids).map(values => ({ values, placeholders: sqlPlaceholders(values) }));
  return function collect<Row extends { [K in keyof Row]: SQLOutputValue }>(
    sql: (placeholders: string) => string, handle: (row: Row) => void,
  ) {
    for (const { values, placeholders } of batches) {
      for (const row of select<Row>(db, sql(placeholders)).iterate(...values)) handle(row);
    }
  };
}

export function entryRowsByIds(db: DatabaseSync, ids: readonly string[]): EntrySummaryRow[] {
  const byId = new Map<string, EntrySummaryRow>();
  const collect = batchReader(db, [...new Set(ids)]);
  collect<EntrySummaryRow>(placeholders => `
    SELECT ${ENTRY_SUMMARY_COLUMNS}
    FROM entries e
    WHERE e.id IN (${placeholders})
  `, row => byId.set(row.id, row));
  return ids.map(id => byId.get(id)).filter(row => row !== undefined);
}

export function entrySummariesFromRows(
  db: DatabaseSync, rows: readonly EntrySummaryRow[], dictionary: { tagRegistry: readonly TagRegistryEntry[] },
): EntrySummary[] {
  if (!rows.length) return [];
  // A report may refer to a single entry multiple times. Load each ID once
  // even when the occurrences are on different sides of a SQL batch boundary.
  const entries = new Map<string, SummaryInput>();
  for (const row of rows) entries.set(row.id, { ...row, tags: [], definitions: [] });
  const collect = batchReader(db, [...entries.keys()]);
  const definitions = new Map<string, DefinitionSummary>();
  type DefinitionRow = { entryId: string; id: string; position: number; meaning: string | null };
  collect<DefinitionRow>(placeholders => `
    SELECT id, entry_id AS entryId, position, meaning
    FROM definitions
    WHERE entry_id IN (${placeholders})
    ORDER BY entry_id ASC, position ASC
  `, ({ entryId, id, position, meaning }) => {
    const definition: DefinitionSummary = { id, position, meaning, tags: [] };
    entries.get(entryId)!.definitions.push(definition);
    definitions.set(id, definition);
  });
  collect<DefinitionTagRow>(DEFINITION_TAGS_BY_ENTRY_SQL, row => {
    definitions.get(row.definitionId)!.tags.push(row.tag);
  });
  collect<TagRow>(ENTRY_TAGS_SQL, row => {
    if (row.tag) entries.get(row.entryId)!.tags.push(row.tag);
  });
  return rows.map(row => entrySummary(entries.get(row.id)!, dictionary));
}

export function readEntryDetails(db: DatabaseSync, rows: readonly EntryRow[]) {
  if (!rows.length) return [];
  const details = collectEntryDetails(rows);
  const collect = batchReader(db, rows.map(row => row.id));
  collect((placeholders) => `
    SELECT id, entry_id AS entryId, position, meaning, notes
    FROM definitions
    WHERE entry_id IN (${placeholders})
    ORDER BY entry_id ASC, position ASC
  `, details.definition);
  collect(DEFINITION_TAGS_BY_ENTRY_SQL, details.definitionTag);
  collect(DEFINITION_EXAMPLES_BY_ENTRY_SQL, details.example);
  collect(ENTRY_TAGS_SQL, details.tag);
  collect((placeholders) => `
    SELECT entry_id AS entryId, target_entry_id AS targetEntryId, source_text AS sourceText
    FROM entry_sources
    WHERE entry_id IN (${placeholders})
    ORDER BY entry_id ASC, target_entry_id IS NULL, position ASC
  `, details.source);

  collect((placeholders) => `
    SELECT entry_id AS entryId, template_table_id AS tableId, notes,
      COALESCE(created_at, '') AS createdAt, COALESCE(updated_at, '') AS updatedAt
    FROM entry_morphology_tables
    WHERE entry_id IN (${placeholders})
    ORDER BY entry_id ASC, position ASC, template_table_id ASC
  `, details.table);

  collect((placeholders) => `
    SELECT entry_id AS entryId, template_table_id AS tableId,
      row_id AS rowId, column_id AS columnId, kind, value
    FROM entry_morphology_cell_overrides
    WHERE entry_id IN (${placeholders})
    ORDER BY entry_id ASC, template_table_id ASC, row_id ASC, column_id ASC
  `, details.override);
  return details.entries;
}

export function directDerivedRows(db: DatabaseSync, entryId: string) {
  return select<EntrySummaryRow>(db, `
    SELECT DISTINCT ${ENTRY_SUMMARY_COLUMNS}
    FROM entries e JOIN entry_sources s ON s.entry_id = e.id
    WHERE s.target_entry_id = ? AND e.id <> ?
    ORDER BY ${sqlOrderClause("lemmaAsc")}
  `).all(entryId, entryId);
}

export function entrySourcesFromDatabase(db: DatabaseSync, entryId: string) {
  return select<{ sourceText: string; targetEntryId: string | null }>(db, `
    SELECT source_text AS sourceText, target_entry_id AS targetEntryId
    FROM entry_sources
    WHERE entry_id = ?
    ORDER BY target_entry_id IS NULL, position ASC
  `).all(entryId);
}
