import { apiError } from "./api-error.mts";
import { isPlainRecord } from "./plain-record.mts";
import {
  createMorphologyResolver, extractMorphologyFunctionCalls, morphologyAssignmentKey, morphologyCellKey,
  type Morphology, type MorphologyAxisItem, type MorphologyFunctions, type MorphologyShape, type MorphologySlot,
  type MorphologyTable, type MorphologyTemplateCell,
} from "./morphology-model.mts";

type SlotRow = Omit<MorphologySlot, "tables"> & { position: number };
type TableRow = Omit<MorphologyTable, "cells" | "rows" | "columns"> & { slotId: string; position: number };
type AxisRow = MorphologyAxisItem & { tableId: string; position: number };
type CellRow = MorphologyTemplateCell & { tableId: string };
type Index = ReturnType<typeof morphologyIndex>;
type AxisMapping = { rowIds: Map<string, string>; columnIds: Map<string, string> };
interface ShapeChange {
  beforeShape: MorphologyShape;
  nextRowIds: Set<string>;
  nextColumnIds: Set<string>;
  axisMapping: AxisMapping | undefined;
}

function jsonEqual(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sortedSet(values: readonly string[]) {
  return [...new Set(values)].sort();
}

function morphologyIndex(morphology: Morphology) {
  const slots = new Map<string, SlotRow>();
  const tables = new Map<string, TableRow>();
  const rows = new Map<string, AxisRow>();
  const columns = new Map<string, AxisRow>();
  const cells = new Map<string, CellRow>();
  morphology.slots.forEach(({ tables: slotTables, ...slot }, position) => {
    slots.set(slot.id, { ...slot, position });
    slotTables.forEach((table, tablePosition) => {
      const tableId = table.id;
      tables.set(tableId, {
        id: tableId, slotId: slot.id, position: tablePosition, title: table.title, notes: table.notes,
        matchRules: table.matchRules, inheritsFrom: table.inheritsFrom, createdAt: table.createdAt, updatedAt: table.updatedAt,
      });
      table.rows?.forEach((row, rowPosition) => rows.set(row.id, { ...row, tableId, position: rowPosition }));
      table.columns?.forEach((column, columnPosition) => columns.set(column.id, { ...column, tableId, position: columnPosition }));
      table.cells.forEach((cell) => cells.set(morphologyCellKey(tableId, morphologyCellKey(cell.rowId, cell.columnId)), {
        ...cell, tableId,
      }));
    });
  });
  return { slots, tables, rows, columns, cells, resolver: createMorphologyResolver(morphology) };
}

function planRowChanges<Row>(previous: ReadonlyMap<string, Row>, next: ReadonlyMap<string, Row>) {
  return {
    upsert: [...next].filter(([id, row]) => !previous.has(id) || !jsonEqual(previous.get(id), row))
      .map(([, row]) => row),
    remove: [...previous].filter(([id]) => !next.has(id)).map(([, row]) => row),
  };
}

function indexChanges(previous: Index, next: Index) {
  return {
    slots: planRowChanges(previous.slots, next.slots),
    tables: planRowChanges(previous.tables, next.tables),
    rows: planRowChanges(previous.rows, next.rows),
    columns: planRowChanges(previous.columns, next.columns),
    cells: planRowChanges(previous.cells, next.cells),
  };
}

function changedFunctionNames(previous: MorphologyFunctions, next: MorphologyFunctions) {
  const names = ["leftV", "rightV"] as const;
  return new Set<string>(names.filter(name => !jsonEqual(sortedSet(previous[name]), sortedSet(next[name]))));
}

function shapeIds(shape: MorphologyShape) {
  return [shape.rows.map(({ id }) => id), shape.columns.map(({ id }) => id)];
}

function planProjection(
  previous: Index, next: Index, rows: ReturnType<typeof indexChanges>,
  functionNames: ReadonlySet<string>, mappedTableIds: Iterable<string>, assignmentChanged: boolean,
) {
  const generationTableIds = new Set<string>();
  for (const cell of rows.cells.upsert) generationTableIds.add(cell.tableId);
  for (const cell of rows.cells.remove) generationTableIds.add(cell.tableId);
  for (const table of rows.tables.remove) generationTableIds.add(table.id);
  for (const id of mappedTableIds) generationTableIds.add(id);
  if (functionNames.size) {
    next.cells.forEach((cell) => {
      if (cell.kind === "rule" && extractMorphologyFunctionCalls(cell.sourceText).some(({ name }) => functionNames.has(name))) {
        generationTableIds.add(cell.tableId);
      }
    });
  }

  const axisOrderTableIds = new Set<string>();
  const childrenById = new Map<string, string[]>();
  next.tables.forEach((table, tableId) => {
    if (table.inheritsFrom) {
      const siblings = childrenById.get(table.inheritsFrom);
      if (siblings) siblings.push(tableId);
      else childrenById.set(table.inheritsFrom, [tableId]);
    }
    const before = previous.tables.get(tableId);
    if (!before || before.inheritsFrom !== table.inheritsFrom) generationTableIds.add(tableId);
    if (before && !table.inheritsFrom && !before.inheritsFrom) {
      const beforeAxes = shapeIds(previous.resolver.tableShape(tableId));
      const afterAxes = shapeIds(next.resolver.tableShape(tableId));
      if (!jsonEqual(beforeAxes, afterAxes)) {
        if (jsonEqual(beforeAxes.map(sortedSet), afterAxes.map(sortedSet))) axisOrderTableIds.add(tableId);
        else generationTableIds.add(tableId);
      }
    }
  });
  // Set iteration visits newly added children, including deeper descendants.
  const includeDescendants = (ids: Set<string>) => {
    for (const tableId of ids) {
      childrenById.get(tableId)?.forEach((childId) => ids.add(childId));
    }
  };
  includeDescendants(generationTableIds);
  includeDescendants(axisOrderTableIds);
  return {
    assignmentChanged,
    tableOrderChanged: !jsonEqual([...previous.tables.keys()], [...next.tables.keys()]),
    generationTableIds,
    axisOrderTableIds,
  };
}

function invalidInheritanceChange(tableId: unknown, reason: string): never {
  throw apiError("Invalid morphology inheritance change", 400, "invalid_morphology_inheritance", { tableId, reason });
}

function axisIdMap(value: unknown, oldAxis: MorphologyAxisItem[], newAxis: MorphologyAxisItem[], tableId: string) {
  if (!isPlainRecord(value)) invalidInheritanceChange(tableId, "invalid_coordinate_map");
  const source = new Set(oldAxis.map(({ id }) => id));
  const available = new Set(newAxis.map(({ id }) => id));
  const pairs = new Map<string, string>();
  for (const [oldId, newId] of Object.entries(value)) {
    if (!source.has(oldId) || typeof newId !== "string" || !available.delete(newId)) {
      invalidInheritanceChange(tableId, "invalid_coordinate");
    }
    pairs.set(oldId, newId);
  }
  return pairs;
}

function planCoordinateMappings(previous: Index, next: Index, coordinateMappings: unknown) {
  if (!Array.isArray(coordinateMappings)) invalidInheritanceChange(undefined, "invalid_coordinate_mappings");
  const result = new Map<string, AxisMapping>();
  let earliestWriteTime = 0;
  coordinateMappings.forEach((mapping: unknown) => {
    if (!isPlainRecord(mapping)) invalidInheritanceChange(undefined, "invalid_coordinate_mapping_table");
    const tableId = mapping.tableId;
    if (typeof tableId !== "string") invalidInheritanceChange(tableId, "invalid_coordinate_mapping_table");
    const before = previous.tables.get(tableId);
    if (!before || !next.tables.has(tableId) || result.has(tableId) || typeof mapping.expectedUpdatedAt !== "string") {
      invalidInheritanceChange(tableId, "invalid_coordinate_mapping_table");
    }
    if (before.updatedAt !== mapping.expectedUpdatedAt) {
      throw apiError("Morphology coordinates already changed", 409, "morphology_coordinates_changed", { tableId });
    }
    // Even a same-millisecond save must retire the version used to remap the axes.
    earliestWriteTime = Math.max(earliestWriteTime, (Date.parse(mapping.expectedUpdatedAt) || 0) + 1);
    const source = previous.resolver.tableShape(tableId);
    const target = next.resolver.tableShape(tableId);
    result.set(tableId, {
      rowIds: axisIdMap(mapping.rowIdMap, source.rows, target.rows, tableId),
      columnIds: axisIdMap(mapping.columnIdMap, source.columns, target.columns, tableId),
    });
  });
  return { mappings: result, earliestWriteTime };
}

// Moving saved axes to a new root preserves the coordinates owned by their original family.
function carriesPreviousAxes(previous: Index, beforeShape: MorphologyShape, afterShape: MorphologyShape) {
  if (previous.tables.has(afterShape.id)) return false;
  const owners = new Set([
    ...afterShape.rows.map(({ id }) => previous.rows.get(id)?.tableId),
    ...afterShape.columns.map(({ id }) => previous.columns.get(id)?.tableId),
  ]);
  owners.delete(undefined);
  return owners.size === 1 && owners.has(beforeShape.id);
}

function planReferenceChanges(
  previous: Index, next: Index, removedTables: TableRow[], coordinateMappings: ReadonlyMap<string, AxisMapping>,
) {
  const shapeChanges = new Map<string, ShapeChange>();
  next.tables.forEach((table, tableId) => {
    const before = previous.tables.get(tableId);
    if (!before) return;
    const beforeShape = previous.resolver.tableShape(tableId);
    const afterShape = next.resolver.tableShape(tableId);
    const axisMapping = coordinateMappings.get(tableId);
    if (beforeShape.id !== afterShape.id && !axisMapping
      && !carriesPreviousAxes(previous, beforeShape, afterShape)) {
      invalidInheritanceChange(tableId, table.inheritsFrom ? "parent_has_different_root" : "coordinate_mapping_required");
    }
    const nextRowIds = new Set(afterShape.rows.map(({ id }) => id));
    const nextColumnIds = new Set(afterShape.columns.map(({ id }) => id));
    if (axisMapping || beforeShape.rows.some(({ id }) => !nextRowIds.has(id))
      || beforeShape.columns.some(({ id }) => !nextColumnIds.has(id))) {
      shapeChanges.set(tableId, { beforeShape, nextRowIds, nextColumnIds, axisMapping });
    }
  });
  return {
    removedTables: new Map(removedTables.map((table) => [table.id, table])),
    shapeChanges,
  };
}

function planMorphologyWrite(
  previousMorphology: Morphology, nextMorphology: Morphology,
  { coordinateMappings = [] }: { coordinateMappings?: unknown } = {},
) {
  const previous = morphologyIndex(previousMorphology);
  const next = morphologyIndex(nextMorphology);
  const { mappings, earliestWriteTime } = planCoordinateMappings(previous, next, coordinateMappings);
  const rows = indexChanges(previous, next);
  // An override-only relocation still advances the table version so it cannot be applied twice.
  const upsertedTableIds = new Set(rows.tables.upsert.map(({ id }) => id));
  for (const id of mappings.keys()) {
    // planCoordinateMappings accepts only tables present in both versions.
    if (!upsertedTableIds.has(id)) rows.tables.upsert.push(next.tables.get(id)!);
  }
  const blobChanged = !jsonEqual(previousMorphology.functions, nextMorphology.functions);
  const functionNames = changedFunctionNames(previousMorphology.functions, nextMorphology.functions);
  return {
    previous: previousMorphology,
    earliestWriteTime,
    next: nextMorphology,
    rows,
    projection: planProjection(
      previous, next, rows, functionNames, mappings.keys(),
      morphologyAssignmentKey(previousMorphology) !== morphologyAssignmentKey(nextMorphology),
    ),
    references: planReferenceChanges(previous, next, rows.tables.remove, mappings),
    blobChanged,
    hasStorageChanges: blobChanged || Object.values(rows).some(({ upsert, remove }) => upsert.length || remove.length),
  };
}

export type MorphologyWritePlan = ReturnType<typeof planMorphologyWrite>;
export { planMorphologyWrite };
