import type { DatabaseSync } from "node:sqlite";
import type { AnalysisTasks } from "./analysis-query-model.mts";
import type { CorpusText } from "./api-contract.mts";
import type { MorphologyAnalysisInput } from "./morphology-analysis-feature.mts";
import type { MorphologyMode } from "./morphology-model.mts";
import type { QualityEntry } from "./quality-model.mts";
import { buildOrthographyDistribution } from "./orthography-model.mts";
import { activityDaySql, CORPUS_ITEM_ORDER_SQL, hasTextSql, select } from "./sqlite-select.mts";

type Pronunciation = { id: string; lemma: string; pronunciation: string };
type TagRow = { entryId: string; tag: string };
type DefinitionTags = { id: string; tags: string[] };
type MatchEntry = { id: string; tags: string[]; definitions: DefinitionTags[] };

export function entryStats(db: DatabaseSync): AnalysisTasks["entryStats"] {
  const row = select<AnalysisTasks["entryStats"]>(db, `
    SELECT
      (SELECT COUNT(*) FROM entries) AS entryCount,
      (SELECT COUNT(*) FROM definitions WHERE ${hasTextSql("meaning")}) AS definitionCount,
      (SELECT COUNT(DISTINCT entry_id) FROM definitions WHERE ${hasTextSql("meaning")}) AS definitionEntryCount,
      (SELECT COUNT(*) FROM definition_examples) AS exampleCount,
      (SELECT COUNT(DISTINCT entry_id) FROM definition_examples) AS exampleEntryCount,
      (SELECT COUNT(*) FROM entries WHERE ${hasTextSql("notes")}) AS noteEntryCount,
      (SELECT COUNT(DISTINCT entry_id) FROM entry_sources) AS sourceEntryCount,
      (SELECT COUNT(*) FROM (
        SELECT entry_id
        FROM entry_sources
        GROUP BY entry_id
        HAVING COUNT(*) >= 2
      )) AS multiSourceEntryCount,
      (SELECT COUNT(*) FROM entries WHERE ${hasTextSql("pronunciation")}) AS ipaEntryCount,
      (SELECT COUNT(*) FROM entries isolated
        WHERE NOT EXISTS (SELECT 1 FROM entry_sources own WHERE own.entry_id = isolated.id)
          AND NOT EXISTS (SELECT 1 FROM entry_sources ref WHERE ref.target_entry_id = isolated.id)
      ) AS isolatedRootEntryCount
  `).get()!;
  return { ...row };
}

export function activityStats(db: DatabaseSync, limit: number | null): AnalysisTasks["activityStats"] {
  const dateBuckets = (column: "created_at" | "updated_at") => {
    const statement = select<{ day: string; entryCount: number }>(db, `
      SELECT ${activityDaySql(column)} AS day, COUNT(*) AS entryCount
      FROM entries
      WHERE ${activityDaySql(column)} IS NOT NULL
      GROUP BY day ORDER BY day DESC
      ${limit ? "LIMIT ?" : ""}
    `);
    const rows = limit ? statement.all(limit) : statement.all();
    return rows.reverse().map(row => ({ ...row }));
  };
  return { created: dateBuckets("created_at"), updated: dateBuckets("updated_at") };
}

export function orthographyStats(db: DatabaseSync): AnalysisTasks["orthographyStats"] {
  const rows = select<{ id: string; lemma: string }>(db, `
    SELECT id, lemma
    FROM entries
    WHERE lemma <> ''
    ORDER BY position ASC, id ASC
  `).all();
  return buildOrthographyDistribution(rows);
}

export function pronunciationRecords(db: DatabaseSync) {
  // hasTextSql excludes NULL and whitespace-only pronunciations.
  return select<Pronunciation>(db, `
    SELECT id, lemma, pronunciation
    FROM entries
    WHERE ${hasTextSql("pronunciation")}
    ORDER BY position ASC, id ASC
  `).all();
}

export function orderedIds(db: DatabaseSync, orderBy: string) {
  return select<{ id: string }>(db, `SELECT e.id FROM entries e ORDER BY ${orderBy}`).all().map(row => row.id);
}

// Match definitionHasContent without reading notes, meanings or examples into
// JS. Untagged definitions still count when they have any other content.
function collectMatchTags(db: DatabaseSync, entries: ReadonlyMap<string, MatchEntry>) {
  for (const { entryId, tag } of select<TagRow>(db, `
    SELECT tags.entry_id AS entryId, tags.tag
    FROM entry_tags tags JOIN entries entry ON entry.id = tags.entry_id
    WHERE entry.morphology_mode = 'auto'
    ORDER BY tags.entry_id ASC, tags.tag ASC
  `).iterate()) {
    entries.get(entryId)!.tags.push(tag);
  }
  type MatchRow = { entryId: string; definitionId: string; tag: string | null };
  let definition: DefinitionTags | undefined;
  for (const { entryId, definitionId, tag } of select<MatchRow>(db, `
    SELECT d.entry_id AS entryId, d.id AS definitionId, tags.tag
    FROM definitions d JOIN entries entry ON entry.id = d.entry_id
    LEFT JOIN definition_tags tags ON tags.definition_id = d.id
    WHERE entry.morphology_mode = 'auto'
      AND (tags.tag IS NOT NULL OR ${hasTextSql("d.meaning")} OR ${hasTextSql("d.notes")}
        OR EXISTS (SELECT 1 FROM definition_examples link WHERE link.definition_id = d.id))
    ORDER BY d.entry_id ASC, d.position ASC, d.id ASC, tags.tag ASC
  `).iterate()) {
    // All tags for one definition are consecutive and definition IDs unique.
    if (definition?.id !== definitionId) {
      definition = { id: definitionId, tags: [] };
      entries.get(entryId)!.definitions.push(definition);
    }
    if (tag !== null) definition.tags.push(tag);
  }
}

export function automaticMorphologyEntries(db: DatabaseSync) {
  const entries: MatchEntry[] = select<{ id: string }>(db, `
    SELECT id FROM entries WHERE morphology_mode = 'auto' ORDER BY position ASC, id ASC
  `).all().map(({ id }) => ({ id, tags: [], definitions: [] }));
  collectMatchTags(db, new Map(entries.map(entry => [entry.id, entry])));
  return entries;
}

export function morphologyAnalysisInput(
  db: DatabaseSync, id: string, slots: MorphologyAnalysisInput["dictionary"]["morphology"]["slots"],
): MorphologyAnalysisInput {
  type RecordRow = { id: string; lemma: string; morphologyMode: MorphologyMode };
  type TableRow = { tableId: string; overrideCellCount: number };
  type Entry = MatchEntry & RecordRow & { morphologyTables: TableRow[] };
  const entries: Entry[] = select<RecordRow>(db, `
    SELECT id, lemma, morphology_mode AS morphologyMode
    FROM entries
    ORDER BY position ASC, id ASC
  `).all().map(row => ({ ...row, tags: [], definitions: [], morphologyTables: [] }));
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  collectMatchTags(db, byId);
  for (const { entryId, tableId, overrideCellCount } of select<TableRow & { entryId: string }>(db, `
    SELECT et.entry_id AS entryId, et.template_table_id AS tableId, COUNT(ov.entry_id) AS overrideCellCount
    FROM entry_morphology_tables et
    LEFT JOIN entry_morphology_cell_overrides ov
      ON ov.entry_id = et.entry_id AND ov.template_table_id = et.template_table_id
    GROUP BY et.entry_id, et.template_table_id
    ORDER BY et.entry_id ASC, et.position ASC, et.template_table_id ASC
  `).iterate()) {
    byId.get(entryId)!.morphologyTables.push({ tableId, overrideCellCount });
  }
  return { dictionary: { id, morphology: { slots } }, entries };
}

// These reads cover all entries and definitions. The foreign keys guarantee
// that every tag and source has its owner in the maps.
export function qualityInputRecords(db: DatabaseSync): QualityEntry[] {
  type Definition = DefinitionTags & { meaning: string };
  type RecordRow = { id: string; lemma: string; pronunciation: string | null };
  type Entry = Pronunciation & { tags: string[]; definitions: Definition[]; sources: { entryId: string; text: string }[] };
  const records: Entry[] = select<RecordRow>(db, `
    SELECT id, lemma, pronunciation FROM entries ORDER BY position ASC, id ASC
  `).all().map(row => ({
    id: row.id, lemma: row.lemma, pronunciation: row.pronunciation || "", tags: [], definitions: [], sources: [],
  }));
  const byId = new Map(records.map(record => [record.id, record]));
  for (const { entryId, tag } of select<TagRow>(db, `
    SELECT entry_id AS entryId, tag FROM entry_tags ORDER BY entry_id ASC, tag ASC
  `).iterate()) {
    byId.get(entryId)!.tags.push(tag);
  }
  type DefinitionRow = { entryId: string; id: string; meaning: string | null };
  const definitions = new Map<string, Definition>();
  for (const row of select<DefinitionRow>(db, `
    SELECT entry_id AS entryId, id, meaning FROM definitions ORDER BY entry_id ASC, position ASC
  `).iterate()) {
    const definition: Definition = { id: row.id, meaning: row.meaning || "", tags: [] };
    byId.get(row.entryId)!.definitions.push(definition);
    definitions.set(row.id, definition);
  }
  for (const row of select<{ definitionId: string; tag: string }>(db, `
    SELECT definition_id AS definitionId, tag FROM definition_tags ORDER BY definition_id ASC, tag ASC
  `).iterate()) {
    definitions.get(row.definitionId)!.tags.push(row.tag);
  }
  type Source = { entryId: string; targetEntryId: string | null; sourceText: string };
  for (const row of select<Source>(db, `
    SELECT entry_id AS entryId, target_entry_id AS targetEntryId, source_text AS sourceText
    FROM entry_sources ORDER BY entry_id ASC, target_entry_id IS NULL, position ASC
  `).iterate()) {
    byId.get(row.entryId)!.sources.push({ entryId: row.targetEntryId || "", text: row.sourceText });
  }
  return records;
}

export function corpusQualityInput(db: DatabaseSync): (CorpusText & { id: string })[] {
  type CorpusRow = { id: string; name: string; groupName: string; content: string };
  return select<CorpusRow>(db, `
    SELECT ci.id, ci.name, ci.group_name AS groupName, ci.content
    FROM corpus_items ci
    ORDER BY ${CORPUS_ITEM_ORDER_SQL}
  `).all().map(row => ({ id: row.id, name: row.name, group: row.groupName, content: row.content }));
}
