import type { DatabaseSync } from "node:sqlite";
import type { MorphologyReferences } from "./api-contract.mts";
import { sameStrings } from "./entry-write-plan.mts";
import {
  createMorphologyResolver, type Morphology, type MorphologyLayout, type MorphologyMode,
  type MorphologyOverride, type MorphologyShape, type MorphologySlot,
} from "./morphology-model.mts";
import type { MorphologyWritePlan } from "./morphology-write-plan.mts";
import { automaticMorphologyEntries } from "./sqlite-analysis-input.mts";
import { chunkArray, select, sqlPlaceholders } from "./sqlite-select.mts";

type LayerKey = { entryId: string; tableId: string };
type LayerRow = LayerKey & { position: number; lemma: string; mode: MorphologyMode };
type CellKey = LayerKey & { rowId: string; columnId: string };
type OverrideRow = LayerRow & CellKey & { kind: MorphologyOverride["kind"]; value: string | null; notes: string };
type Target = Omit<MorphologyReferences["targets"][number], "entryCount"> & { label: string };
type Reference = (
  | LayerKey & { reason: "overlay" | "manual_table" }
  | CellKey & { reason: "override" }
) & { lemma: string; rowId?: string; columnId?: string };
type Sample = { reference: Reference; position: number };
interface ReferenceChanges {
  layers: LayerKey[];
  dropped: CellKey[];
  moved: (OverrideRow & { nextRowId: string; nextColumnId: string })[];
  possiblyEmpty: Map<string, LayerKey>;
  entryIdsWithRemovedNotes: Set<string>;
  details: {
    referenceCount: number;
    targets: (Target & { entryCount: number })[];
    references: Reference[];
  };
}

export function morphologyModuleBlob(morphology: Morphology) {
  return { functions: morphology.functions };
}

// Plan against the old axes. The confirmation counts every affected reference,
// but the error response carries only the first 50 in dictionary order.
export function morphologyReferenceChanges(
  db: DatabaseSync, { removedTables, shapeChanges }: MorphologyWritePlan["references"],
): ReferenceChanges {
  const changes: ReferenceChanges = {
    layers: [],
    dropped: [],
    moved: [],
    possiblyEmpty: new Map(),
    entryIdsWithRemovedNotes: new Set(),
    details: { referenceCount: 0, targets: [], references: [] },
  };
  const targets = new Map<string, { target: Target; entryIds: Set<string> }>();
  const sample: Sample[] = [];
  const compareSample = (a: Sample, b: Sample) => a.position - b.position
    || a.reference.entryId.localeCompare(b.reference.entryId)
    || a.reference.tableId.localeCompare(b.reference.tableId)
    || (a.reference.rowId || "").localeCompare(b.reference.rowId || "")
    || (a.reference.columnId || "").localeCompare(b.reference.columnId || "");
  const record = (reference: Reference, affectedTargets: Target[], position: number) => {
    changes.details.referenceCount += 1;
    const candidate = { reference, position };
    if (sample.length < 50 || compareSample(candidate, sample.at(-1)!) < 0) {
      const index = sample.findIndex((item) => compareSample(candidate, item) < 0);
      if (index < 0) sample.push(candidate);
      else sample.splice(index, 0, candidate);
      if (sample.length > 50) sample.pop();
    }
    affectedTargets.forEach((target) => {
      const key = JSON.stringify([target.tableId, target.rowId, target.columnId]);
      if (!targets.has(key)) targets.set(key, { target, entryIds: new Set() });
      targets.get(key)!.entryIds.add(reference.entryId);
    });
  };
  const deletedTableTarget = (id: string) => ({ tableId: id, label: removedTables.get(id)!.title || id });
  chunkArray([...removedTables.keys()]).forEach((ids) => {
    for (const row of select<LayerRow>(db, `
      SELECT et.entry_id AS entryId, et.template_table_id AS tableId, e.lemma, e.position, e.morphology_mode AS mode
      FROM entry_morphology_tables et JOIN entries e ON e.id = et.entry_id
      WHERE et.template_table_id IN (${sqlPlaceholders(ids)})
      ORDER BY e.position ASC, e.id ASC, et.template_table_id ASC
    `).iterate(...ids)) {
      const { entryId, lemma, tableId, mode } = row;
      changes.layers.push(row);
      changes.entryIdsWithRemovedNotes.add(entryId);
      record({ entryId, lemma, tableId, reason: mode === "manual" ? "manual_table" : "overlay" },
        [deletedTableTarget(tableId)], row.position);
    }
  });
  const axisTarget = (shape: MorphologyShape, axis: "rows" | "columns", id: string): Target => {
    const field = axis === "rows" ? "rowId" : "columnId";
    const position = shape[axis].findIndex((item) => item.id === id);
    return { tableId: shape.id, [field]: id, label: shape[axis][position].label || String(position + 1) };
  };
  chunkArray([...removedTables.keys(), ...shapeChanges.keys()]).forEach((ids) => {
    for (const row of select<OverrideRow>(db, `
      SELECT ov.entry_id AS entryId, ov.template_table_id AS tableId, ov.row_id AS rowId, ov.column_id AS columnId,
        ov.kind, ov.value, e.lemma, e.position, e.morphology_mode AS mode, et.notes
      FROM entry_morphology_cell_overrides ov
      JOIN entries e ON e.id = ov.entry_id
      JOIN entry_morphology_tables et ON et.entry_id = ov.entry_id AND et.template_table_id = ov.template_table_id
      WHERE ov.template_table_id IN (${sqlPlaceholders(ids)})
      ORDER BY e.position ASC, e.id ASC, ov.template_table_id ASC, ov.row_id ASC, ov.column_id ASC
    `).iterate(...ids)) {
      const { entryId, lemma, tableId, rowId, columnId } = row;
      const reference: Reference = { entryId, lemma, tableId, rowId, columnId, reason: "override" };
      if (removedTables.has(tableId)) {
        record(reference, [deletedTableTarget(tableId)], row.position);
        continue;
      }
      const { beforeShape, nextRowIds, nextColumnIds, axisMapping } = shapeChanges.get(tableId)!;
      const nextRowId = axisMapping ? axisMapping.rowIds.get(rowId) : rowId;
      const nextColumnId = axisMapping ? axisMapping.columnIds.get(columnId) : columnId;
      const affectedTargets: Target[] = [];
      if (nextRowId === undefined || !nextRowIds.has(nextRowId)) {
        affectedTargets.push(axisTarget(beforeShape, "rows", rowId));
      }
      if (nextColumnId === undefined || !nextColumnIds.has(nextColumnId)) {
        affectedTargets.push(axisTarget(beforeShape, "columns", columnId));
      }
      if (affectedTargets.length) {
        record(reference, affectedTargets, row.position);
        changes.dropped.push(row);
        if (row.mode === "auto" && !row.notes.trim()) {
          changes.possiblyEmpty.set(JSON.stringify([entryId, tableId]), row);
        }
      } else if (rowId !== nextRowId || columnId !== nextColumnId) {
        // Both mapped coordinates belong to the new shape.
        changes.moved.push({ ...row, nextRowId: nextRowId!, nextColumnId: nextColumnId! });
      }
    }
  });
  changes.details.targets = [...targets.values()].map(({ target, entryIds }) => ({ ...target, entryCount: entryIds.size }));
  changes.details.references = sample.map(({ reference }) => reference);
  return changes;
}

export function removeMorphologyReferences(db: DatabaseSync, changes: ReferenceChanges) {
  if (changes.layers.length) {
    const remove = db.prepare("DELETE FROM entry_morphology_tables WHERE entry_id = ? AND template_table_id = ?");
    changes.layers.forEach(({ entryId, tableId }) => remove.run(entryId, tableId));
  }
  if (changes.dropped.length || changes.moved.length) {
    const remove = db.prepare(`
      DELETE FROM entry_morphology_cell_overrides
      WHERE entry_id = ? AND template_table_id = ? AND row_id = ? AND column_id = ?
    `);
    const removeOverride = ({ entryId, tableId, rowId, columnId }: CellKey) => remove.run(entryId, tableId, rowId, columnId);
    changes.dropped.forEach(removeOverride);
    changes.moved.forEach(removeOverride);
  }
}

export function restoreMorphologyReferences(db: DatabaseSync, changes: ReferenceChanges) {
  if (changes.moved.length) {
    const insert = db.prepare(`
      INSERT INTO entry_morphology_cell_overrides(entry_id, template_table_id, row_id, column_id, kind, value)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    changes.moved.forEach(({ entryId, tableId, nextRowId, nextColumnId, kind, value }) => {
      insert.run(entryId, tableId, nextRowId, nextColumnId, kind, value);
    });
  }
  if (changes.possiblyEmpty.size) {
    const prune = db.prepare(`
      DELETE FROM entry_morphology_tables
      WHERE entry_id = ? AND template_table_id = ?
        AND NOT EXISTS (
          SELECT 1 FROM entry_morphology_cell_overrides
          WHERE entry_id = ? AND template_table_id = ?
        )
    `);
    changes.possiblyEmpty.forEach(({ entryId, tableId }) => {
      if (prune.run(entryId, tableId, entryId, tableId).changes) changes.entryIdsWithRemovedNotes.add(entryId);
    });
  }
  return changes.entryIdsWithRemovedNotes;
}

export function morphologyProjectionEntryChanges(db: DatabaseSync, plan: MorphologyWritePlan) {
  const { assignmentChanged, tableOrderChanged, generationTableIds, axisOrderTableIds } = plan.projection;
  const rebuild = new Set<string>();
  const reorder = new Map<string, string[]>();
  const manualReorder = new Set<string>();
  const tableIds = new Set([...generationTableIds, ...axisOrderTableIds]);
  chunkArray([...tableIds]).forEach((ids) => {
    for (const { entryId, tableId } of select<LayerKey>(db, `
      SELECT et.entry_id AS entryId, et.template_table_id AS tableId
      FROM entry_morphology_tables et JOIN entries entry ON entry.id = et.entry_id
      WHERE entry.morphology_mode = 'manual' AND et.template_table_id IN (${sqlPlaceholders(ids)})
    `).iterate(...ids)) {
      if (generationTableIds.has(tableId)) rebuild.add(entryId);
      else manualReorder.add(entryId);
    }
  });
  chunkArray([...manualReorder].filter((id) => !rebuild.has(id))).forEach((ids) => {
    for (const { entryId, tableId } of select<LayerKey>(db, `
      SELECT entry_id AS entryId, template_table_id AS tableId
      FROM entry_morphology_tables
      WHERE entry_id IN (${sqlPlaceholders(ids)})
      ORDER BY entry_id ASC, position ASC, template_table_id ASC
    `).iterate(...ids)) {
      if (!reorder.has(entryId)) reorder.set(entryId, []);
      reorder.get(entryId)!.push(tableId);
    }
  });
  if (assignmentChanged || tableOrderChanged || tableIds.size) {
    const previous = createMorphologyResolver(plan.previous);
    const next = assignmentChanged || tableOrderChanged ? createMorphologyResolver(plan.next) : previous;
    automaticMorphologyEntries(db).forEach((entry) => {
      const before = previous.entryTableIds(entry);
      const after = next === previous ? before : next.entryTableIds(entry);
      const beforeSet = new Set(before);
      if (before.length !== after.length || after.some((id) => !beforeSet.has(id) || generationTableIds.has(id))) {
        rebuild.add(entry.id);
      } else if (!sameStrings(before, after) || after.some((id) => axisOrderTableIds.has(id))) {
        reorder.set(entry.id, after);
      }
    });
  }
  return { rebuild: [...rebuild], reorder };
}

export function writeMorphologyPlan(
  db: DatabaseSync, plan: MorphologyWritePlan, now: string, { preserveTimestamps = false } = {},
) {
  const { slots, tables, rows, columns, cells } = plan.rows;
  db.exec("PRAGMA defer_foreign_keys = ON");
  if (cells.remove.length) {
    const remove = db.prepare("DELETE FROM morphology_template_cells WHERE table_id = ? AND row_id = ? AND column_id = ?");
    cells.remove.forEach(({ tableId, rowId, columnId }) => remove.run(tableId, rowId, columnId));
  }
  const timestamps = (row: Pick<MorphologySlot, "createdAt" | "updatedAt">) =>
    [row.createdAt || now, preserveTimestamps ? row.updatedAt || now : now];
  if (slots.upsert.length) {
    const upsert = db.prepare(`
      INSERT INTO morphology_slots(id, position, name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET position = excluded.position, name = excluded.name,
        updated_at = excluded.updated_at
    `);
    slots.upsert.forEach((row) => upsert.run(row.id, row.position, row.name, ...timestamps(row)));
  }
  if (tables.upsert.length) {
    const upsert = db.prepare(`
      INSERT INTO morphology_template_tables(id, slot_id, position, title, notes, match_rules_json, inherits_from, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET slot_id = excluded.slot_id, position = excluded.position, title = excluded.title,
        notes = excluded.notes, match_rules_json = excluded.match_rules_json, inherits_from = excluded.inherits_from,
        updated_at = excluded.updated_at
    `);
    tables.upsert.forEach((row) => upsert.run(
      row.id, row.slotId, row.position, row.title, row.notes, JSON.stringify(row.matchRules), row.inheritsFrom, ...timestamps(row),
    ));
  }
  for (const [axis, changes] of [["rows", rows], ["columns", columns]] as const) {
    if (changes.remove.length) {
      const remove = db.prepare(`DELETE FROM morphology_template_${axis} WHERE id = ?`);
      changes.remove.forEach(({ id }) => remove.run(id));
    }
    if (changes.upsert.length) {
      const upsert = db.prepare(`
        INSERT INTO morphology_template_${axis}(id, table_id, position, label) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET table_id = excluded.table_id, position = excluded.position, label = excluded.label
      `);
      changes.upsert.forEach(({ id, tableId, position, label }) => upsert.run(id, tableId, position, label));
    }
  }
  if (tables.remove.length) {
    const remove = db.prepare("DELETE FROM morphology_template_tables WHERE id = ?");
    tables.remove.forEach(({ id }) => remove.run(id));
  }
  if (slots.remove.length) {
    const remove = db.prepare("DELETE FROM morphology_slots WHERE id = ?");
    slots.remove.forEach(({ id }) => remove.run(id));
  }
  if (cells.upsert.length) {
    const upsert = db.prepare(`
      INSERT INTO morphology_template_cells(table_id, row_id, column_id, kind, source_text, target_row_id, target_column_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(table_id, row_id, column_id) DO UPDATE SET kind = excluded.kind, source_text = excluded.source_text,
        target_row_id = excluded.target_row_id, target_column_id = excluded.target_column_id
    `);
    cells.upsert.forEach((cell) => upsert.run(
      cell.tableId, cell.rowId, cell.columnId, cell.kind,
      cell.kind === "rule" ? cell.sourceText : null,
      cell.kind === "refer" ? cell.targetRowId : null, cell.kind === "refer" ? cell.targetColumnId : null,
    ));
  }
}

export function reorderEntryMorphologySearchProjections(
  db: DatabaseSync, entryTables: Map<string, string[]>, morphology: Morphology,
) {
  if (!entryTables.size) return;
  const resolver = createMorphologyResolver(morphology);
  const tableLayouts = new Map<string, Map<string, MorphologyLayout & { offset: number }>>();
  const layoutFor = (tableIds: string[]) => {
    const key = JSON.stringify(tableIds);
    const cached = tableLayouts.get(key);
    if (cached) return cached;
    let offset = 0;
    const layout = new Map(tableIds.map((tableId) => {
      const { rows, columns } = resolver.tableLayout(tableId);
      const position = { rows, columns, offset };
      offset += rows.size * columns.size;
      return [tableId, position];
    }));
    tableLayouts.set(key, layout);
    return layout;
  };
  const update = db.prepare(`
    UPDATE entry_morphology_search_values SET position = ?
    WHERE entry_id = ? AND template_table_id = ? AND row_id = ? AND column_id = ?
  `);
  chunkArray([...entryTables.keys()]).forEach((ids) => {
    // Read the chunk before updating the same table.
    const records = select<CellKey & { position: number }>(db, `
      SELECT entry_id AS entryId, template_table_id AS tableId, row_id AS rowId, column_id AS columnId, position
      FROM entry_morphology_search_values WHERE entry_id IN (${sqlPlaceholders(ids)})
    `).all(...ids);
    records.forEach(({ entryId, tableId, rowId, columnId, position }) => {
      const { rows, columns, offset } = layoutFor(entryTables.get(entryId)!).get(tableId)!;
      const nextPosition = offset + rows.get(rowId)! * columns.size + columns.get(columnId)!;
      if (position !== nextPosition) update.run(nextPosition, entryId, tableId, rowId, columnId);
    });
  });
}
