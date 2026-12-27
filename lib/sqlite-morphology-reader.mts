import type { DatabaseSync } from "node:sqlite";
import type { ApiResponse } from "./api-contract.mts";
import {
  createMorphologyMatcher, morphologyMatchContexts, type AssignmentSlot, type MorphologyMatchContext,
  normalizeMorphologyFunctions, type Morphology, type MorphologyMatchRule, type MorphologySlot,
  type MorphologyTable, type MorphologyTemplateCell,
} from "./morphology-model.mts";
import { automaticMorphologyEntries } from "./sqlite-analysis-input.mts";
import { select, sqlPlaceholders } from "./sqlite-select.mts";

type RuleTable = Pick<MorphologyTable, "id" | "title" | "matchRules">;
type RuleSlot = { id: string; tables: RuleTable[] };
type RuleRow = { id: string; slotId: string; title: string; matchRulesJson: string };
type TableRow = RuleRow & Pick<MorphologyTable, "notes" | "inheritsFrom" | "createdAt" | "updatedAt">;
type AxisRow = { tableId: string; id: string; label: string };
type CellRow = { tableId: string; rowId: string; columnId: string } & (
  | { kind: "rule"; sourceText: string }
  | { kind: "refer"; targetRowId: string; targetColumnId: string }
  | { kind: "absent" }
);

// Match rules are validated on writes and stored as one JSON value per table.
function matchRules(text: string): MorphologyMatchRule[] {
  return JSON.parse(text);
}

const MORPHOLOGY_PREVIEW_SAMPLE_LIMIT = 20;
export interface MorphologyMatchGroup {
  contexts: MorphologyMatchContext[];
  entryCount: number;
  sample: [order: number, entryId: string][];
}

// Automatic-mode entries grouped by their match contexts: resolution depends only on the set
// of context tag lists, and dictionaries have far fewer distinct sets than entries. Each group
// keeps its first entries in entry order as `[order, entryId]`. Cleared with query sessions.
export function readMorphologyMatchGroups(db: DatabaseSync) {
  const groups = new Map<string, MorphologyMatchGroup>();
  automaticMorphologyEntries(db).forEach((entry, order) => {
    const contexts = new Map(morphologyMatchContexts(entry).map(({ tags }) => {
      const sorted = [...tags].sort();
      return [JSON.stringify(sorted), sorted];
    }));
    const groupKey = JSON.stringify([...contexts.keys()].sort());
    let group = groups.get(groupKey);
    if (!group) {
      group = { contexts: [...contexts.values()].map((tags) => ({ definitionId: null, tags })), entryCount: 0, sample: [] };
      groups.set(groupKey, group);
    }
    group.entryCount += 1;
    if (group.sample.length < MORPHOLOGY_PREVIEW_SAMPLE_LIMIT) group.sample.push([order, entry.id]);
  });
  return [...groups.values()];
}

type Preview = ApiResponse<"POST /api/dictionaries/:id/morphology/assignment-preview">;
type PreviewSample = Omit<Preview["sampleEntries"][number], "lemma"> & { order: number };

export function assignmentPreview(
  db: DatabaseSync, saved: AssignmentSlot[], draft: AssignmentSlot[], groups: MorphologyMatchGroup[],
): Preview {
  const before = createMorphologyMatcher(saved);
  const after = createMorphologyMatcher(draft);
  const gained = new Map<string, number>();
  const lost = new Map<string, number>();
  const samples: PreviewSample[] = [];
  let changedEntryCount = 0;
  for (const group of groups) {
    const beforeIds = before.resolveAutomaticTables(group.contexts).tableIds;
    const afterIds = after.resolveAutomaticTables(group.contexts).tableIds;
    const gainedTableIds = afterIds.filter((tableId) => !beforeIds.includes(tableId));
    const lostTableIds = beforeIds.filter((tableId) => !afterIds.includes(tableId));
    if (!gainedTableIds.length && !lostTableIds.length) continue;
    changedEntryCount += group.entryCount;
    gainedTableIds.forEach((tableId) => gained.set(tableId, (gained.get(tableId) || 0) + group.entryCount));
    lostTableIds.forEach((tableId) => lost.set(tableId, (lost.get(tableId) || 0) + group.entryCount));
    group.sample.forEach(([order, entryId]) => samples.push({ order, entryId, gainedTableIds, lostTableIds }));
  }
  // Each group keeps its first entries, so the first changed entries overall are among them.
  samples.sort((left, right) => left.order - right.order);
  const sampled = samples.slice(0, MORPHOLOGY_PREVIEW_SAMPLE_LIMIT);
  const lemmas = new Map(sampled.length ? select<{ id: string; lemma: string }>(db, `
    SELECT id, lemma FROM entries WHERE id IN (${sqlPlaceholders(sampled)})
  `).all(...sampled.map(({ entryId }) => entryId)).map(({ id: entryId, lemma }) => [entryId, lemma]) : []);
  const tableCounts = (counts: Map<string, number>, slots: AssignmentSlot[]) => slots.flatMap((slot) => slot.tables)
    .filter((table) => counts.has(table.id))
    .map((table) => ({ tableId: table.id, entryCount: counts.get(table.id)! }));
  return {
    changedEntryCount,
    gainedByTable: tableCounts(gained, draft),
    lostByTable: tableCounts(lost, saved),
    sampleEntries: sampled.map(({ entryId, gainedTableIds, lostTableIds }) => ({
      entryId, lemma: lemmas.get(entryId)!, gainedTableIds, lostTableIds,
    })),
  };
}

// Assignment previews and analysis need only the slot order and table rules.
// They do not read template cells, inherited shapes or function settings.
export function readAssignmentSlots(db: DatabaseSync) {
  const slots: RuleSlot[] = select<{ id: string }>(db, `
    SELECT id FROM morphology_slots ORDER BY position ASC, id ASC
  `).all().map(row => ({ ...row, tables: [] }));
  const bySlot = new Map(slots.map(slot => [slot.id, slot]));
  for (const row of select<RuleRow>(db, `
    SELECT id, slot_id AS slotId, title, match_rules_json AS matchRulesJson
    FROM morphology_template_tables
    ORDER BY slot_id ASC, position ASC, id ASC
  `).iterate()) {
    bySlot.get(row.slotId)!.tables.push({ id: row.id, title: row.title, matchRules: matchRules(row.matchRulesJson) });
  }
  return slots;
}

// The CHECK constraint of morphology_template_cells fixes the non-null
// columns for each kind. Only the applicable fields belong in the DTO.
function templateCell(row: CellRow): MorphologyTemplateCell {
  const { rowId, columnId, kind } = row;
  if (kind === "rule") return { rowId, columnId, kind, sourceText: row.sourceText };
  if (kind === "refer") return { rowId, columnId, kind, targetRowId: row.targetRowId, targetColumnId: row.targetColumnId };
  return { rowId, columnId, kind };
}

export function readMorphology(db: DatabaseSync, blob: Partial<Pick<Morphology, "functions">> = {}): Morphology {
  const slots: MorphologySlot[] = select<Omit<MorphologySlot, "tables">>(db, `
    SELECT id, name, COALESCE(created_at, '') AS createdAt, COALESCE(updated_at, '') AS updatedAt
    FROM morphology_slots ORDER BY position ASC, id ASC
  `).all().map(row => ({ ...row, tables: [] }));
  const bySlot = new Map(slots.map(slot => [slot.id, slot]));
  const tables = new Map<string, MorphologyTable>();
  for (const { slotId, matchRulesJson, ...metadata } of select<TableRow>(db, `
    SELECT id, slot_id AS slotId, title, notes, inherits_from AS inheritsFrom,
      COALESCE(created_at, '') AS createdAt, COALESCE(updated_at, '') AS updatedAt, match_rules_json AS matchRulesJson
    FROM morphology_template_tables
    ORDER BY slot_id ASC, position ASC, id ASC
  `).iterate()) {
    const table: MorphologyTable = {
      ...metadata, matchRules: matchRules(matchRulesJson),
      ...(metadata.inheritsFrom ? {} : { rows: [], columns: [] }), cells: [],
    };
    bySlot.get(slotId)!.tables.push(table);
    tables.set(table.id, table);
  }
  for (const axis of ["rows", "columns"] as const) {
    for (const { tableId, id, label } of select<AxisRow>(db, `
      SELECT table_id AS tableId, id, label
      FROM morphology_template_${axis}
      ORDER BY table_id ASC, position ASC, id ASC
    `).iterate()) {
      // Only a root template owns axis rows.
      tables.get(tableId)![axis]!.push({ id, label });
    }
  }
  for (const row of select<CellRow>(db, `
    SELECT table_id AS tableId, row_id AS rowId, column_id AS columnId, kind, source_text AS sourceText,
      target_row_id AS targetRowId, target_column_id AS targetColumnId
    FROM morphology_template_cells
    ORDER BY table_id ASC, row_id ASC, column_id ASC
  `).iterate()) {
    tables.get(row.tableId)!.cells.push(templateCell(row));
  }
  return { functions: normalizeMorphologyFunctions(blob.functions), slots };
}
