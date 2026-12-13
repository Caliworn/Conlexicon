import * as morphologyModel from "./morphology-model.mts";
import * as tagModel from "./tag-model.mts";
import * as entityId from "./entity-id.mts";
import type {
  CellCoordinate,
  Morphology,
  MorphologyAxisItem,
  MorphologyMatchRule,
  MorphologyShape,
  MorphologySlot,
  MorphologyTable,
  MorphologyTemplateCell,
} from "./morphology-model.mts";

// Operations on the template page's working copy of a morphology module.
// Every operation returns a new module and leaves its input untouched. A discrete
// operation that would close a reference loop returns `{ error }` instead.
// Undo records are plain data: `applyUndo()` replays them on whatever the draft is now.

const { createMorphologyResolver, findMorphologyReferenceCycle, findMorphologyReferenceCycles, morphologyCellKey } = morphologyModel;

// A rule row whose input was edited keeps the typed text until the row is collected.
export interface DraftMatchRule extends MorphologyMatchRule {
  allText?: string;
  noneText?: string;
}

export interface DraftTable extends MorphologyTable {
  matchRules: DraftMatchRule[];
}

export interface DraftSlot extends MorphologySlot {
  tables: DraftTable[];
}

export interface MorphologyDraft extends Morphology {
  slots: DraftSlot[];
}

export type DraftShape = DraftTable & MorphologyShape;
export type MorphologyAxis = "rows" | "columns";
type CreateId = (prefix: string) => string;

// A saved module or a draft: anything whose slots list tables.
interface TableSource<Table extends MorphologyTable> {
  slots: readonly { tables: readonly Table[] }[];
}

export interface TableLocation {
  slot: DraftSlot;
  slotIndex: number;
  index: number;
  table: DraftTable;
}

type DistributiveOmit<Value, Key extends PropertyKey> = Value extends unknown ? Omit<Value, Key> : never;

// A cell record without its coordinate, as a menu writes it or an undo record restores it.
export type CellRecord = DistributiveOmit<MorphologyTemplateCell, "rowId" | "columnId">;

export interface TableCellRecord {
  tableId: string;
  cell: MorphologyTemplateCell;
}

export interface CellEdits {
  tableId: string;
  cells: CellCoordinate[];
}

export interface FillAxisChange extends CellCoordinate {
  previous: CellRecord | null;
  applied: CellRecord;
}

export interface DeleteTableUndo {
  type: "deleteTable";
  table: DraftTable;
  slot: Omit<DraftSlot, "tables">;
  slotRemoved: boolean;
  slotIndex: number;
  previousSlotId: string | null;
  nextSlotId: string | null;
  index: number;
  previousTableId: string | null;
  nextTableId: string | null;
}

export interface RemoveAxisUndo {
  type: "removeAxis";
  tableId: string;
  axis: MorphologyAxis;
  item: MorphologyAxisItem;
  index: number;
  previousId: string | null;
  nextId: string | null;
  removedCells: TableCellRecord[];
  clearedReferences: TableCellRecord[];
}

export interface FillAxisUndo {
  type: "fillAxis";
  tableId: string;
  axis: MorphologyAxis;
  itemId: string;
  targetItemId: string;
  changes: FillAxisChange[];
}

export type DraftUndo = DeleteTableUndo | RemoveAxisUndo | FillAxisUndo;

export interface CycleError extends CellCoordinate {
  kind: "cycle";
  tableId: string;
  // The shape the table would have taken, when the loop came from changing its parent.
  shape?: MorphologyShape;
}

export type DraftOperationError =
  | CycleError
  | { kind: "has_children"; tableId: string; childTableIds: string[] };

interface Rejected<Error = DraftOperationError> {
  error: Error;
  morphology?: undefined;
}

interface Applied {
  error?: undefined;
  morphology: MorphologyDraft;
}

// Each current row or column ID of a table, mapped to the saved ID it carries on.
export type AxisLineage = ReadonlyMap<string, ReadonlyMap<string, string>>;

export interface AxisMaps {
  rowIdMap: Readonly<Record<string, string>>;
  columnIdMap: Readonly<Record<string, string>>;
}

export type ParentChoice = "self" | "descendant" | "current" | "same-chain" | "cross-chain" | "different-size";

export interface RuleRow {
  index: number;
  all: string[];
  none: string[];
  empty: boolean;
  error: "" | "empty_all" | "conflicting_tags";
}

export interface SlotCoverage {
  tableId: string;
  rowIndexes: number[];
  full: boolean;
}

export interface CoordinateMapping {
  tableId: string;
  expectedUpdatedAt: string;
  rowIdMap: Record<string, string>;
  columnIdMap: Record<string, string>;
}

type UndoFocus = {
  invalid?: undefined;
  focusTableId?: string;
  focusAxis?: { tableId: string; axis: MorphologyAxis; itemId: string };
};

type UndoReplay = { invalid: true } | UndoFocus;

const defaultCreateId: CreateId = entityId.uid;

function clone<Value>(value: Value): Value {
  return structuredClone(value);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function allTables<Table extends MorphologyTable>(morphology: TableSource<Table>): Table[] {
  return morphology.slots.flatMap((slot) => slot.tables);
}

function findTable<Table extends MorphologyTable>(morphology: TableSource<Table>, tableId: string): Table | null {
  for (const slot of morphology.slots) {
    const table = slot.tables.find(({ id }) => id === tableId);
    if (table) return table;
  }
  return null;
}

function locateTable(morphology: MorphologyDraft, tableId: string): TableLocation | null {
  for (let slotIndex = 0; slotIndex < morphology.slots.length; slotIndex += 1) {
    const slot = morphology.slots[slotIndex];
    const index = slot.tables.findIndex(({ id }) => id === tableId);
    if (index >= 0) return { slot, slotIndex, index, table: slot.tables[index] };
  }
  return null;
}

function rootTable<Table extends MorphologyTable>(morphology: TableSource<Table>, tableId: string): Table & MorphologyShape {
  let table = findTable(morphology, tableId);
  while (table?.inheritsFrom) table = findTable(morphology, table.inheritsFrom);
  // Callers pass a table of this module; its chain ends at a root, which holds the axes.
  return table as Table & MorphologyShape;
}

// Operations get table and slot IDs that the page read from the draft they apply to.
function tableIn(morphology: MorphologyDraft, tableId: string): DraftTable {
  return findTable(morphology, tableId)!;
}

function locationIn(morphology: MorphologyDraft, tableId: string): TableLocation {
  return locateTable(morphology, tableId)!;
}

function slotIn(morphology: MorphologyDraft, slotId: string): DraftSlot {
  return morphology.slots.find(({ id }) => id === slotId)!;
}

// Axis operations get the ID of a root table, which holds the axes.
function axisRootIn(morphology: MorphologyDraft, rootId: string): DraftShape {
  return findTable(morphology, rootId) as DraftShape;
}

function childTableIds(morphology: TableSource<MorphologyTable>, tableId: string): string[] {
  return allTables(morphology).filter((table) => table.inheritsFrom === tableId).map(({ id }) => id);
}

// The table itself and everything that inherits from it, parents before children.
function descendantTableIds(morphology: TableSource<MorphologyTable>, tableId: string): string[] {
  const ids = [tableId];
  for (let index = 0; index < ids.length; index += 1) {
    ids.push(...childTableIds(morphology, ids[index]));
  }
  return ids;
}

function newAxisItems(count: number, prefix: string, createId: CreateId): MorphologyAxisItem[] {
  return Array.from({ length: count }, () => ({ id: createId(prefix), label: "" }));
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length, index));
}

// Put `item` back next to the neighbours it had when it was removed.
function insertNearNeighbours<Item extends { id: string }>(
  list: Item[],
  item: Item,
  { previousId, nextId, index }: { previousId: string | null; nextId: string | null; index: number },
): void {
  const nextIndex = nextId ? list.findIndex(({ id }) => id === nextId) : -1;
  if (nextIndex >= 0) {
    list.splice(nextIndex, 0, item);
    return;
  }
  const previousIndex = previousId ? list.findIndex(({ id }) => id === previousId) : -1;
  list.splice(previousIndex >= 0 ? previousIndex + 1 : clampIndex(index, list.length), 0, item);
}

// ---- Tables and slots -------------------------------------------------------

function newTable(createId: CreateId, inheritsFrom: string | null): DraftTable {
  return {
    id: createId("mtable"),
    title: "",
    notes: "",
    matchRules: [],
    inheritsFrom,
    cells: [],
    createdAt: "",
    updatedAt: "",
  };
}

function createTable(
  morphology: MorphologyDraft,
  { slotId = null, afterSlotId = null, rows = 2, columns = 2, createId = defaultCreateId }: {
    slotId?: string | null;
    afterSlotId?: string | null;
    rows?: number;
    columns?: number;
    createId?: CreateId;
  } = {},
): { morphology: MorphologyDraft; tableId: string } {
  const next = clone(morphology);
  const table = newTable(createId, null);
  table.rows = newAxisItems(rows, "mrow", createId);
  table.columns = newAxisItems(columns, "mcol", createId);
  if (slotId) {
    slotIn(next, slotId).tables.push(table);
  } else {
    const slotIndex = next.slots.findIndex(({ id }) => id === afterSlotId);
    next.slots.splice(slotIndex >= 0 ? slotIndex + 1 : next.slots.length, 0, newSlot([table], createId));
  }
  return { morphology: next, tableId: table.id };
}

function newSlot(tables: DraftTable[], createId: CreateId): DraftSlot {
  return { id: createId("mslot"), name: "", tables, createdAt: "", updatedAt: "" };
}

function createChildTable(
  morphology: MorphologyDraft,
  parentId: string,
  { createId = defaultCreateId }: { createId?: CreateId } = {},
): { morphology: MorphologyDraft; tableId: string } {
  const next = clone(morphology);
  const location = locationIn(next, parentId);
  const table = newTable(createId, parentId);
  location.slot.tables.splice(location.index + 1, 0, table);
  return { morphology: next, tableId: table.id };
}

function createParentTable(
  morphology: MorphologyDraft,
  tableId: string,
  { createId = defaultCreateId }: { createId?: CreateId } = {},
): { morphology: MorphologyDraft; tableId: string } {
  const next = clone(morphology);
  const { slot, index } = locationIn(next, tableId);
  const table = slot.tables[index];
  const parent = newTable(createId, table.inheritsFrom);
  if (!table.inheritsFrom) {
    parent.rows = table.rows;
    parent.columns = table.columns;
    delete table.rows;
    delete table.columns;
  }
  table.inheritsFrom = parent.id;
  slot.tables.splice(index, 0, parent);
  return { morphology: next, tableId: parent.id };
}

function updateTable(morphology: MorphologyDraft, tableId: string, changes: Partial<DraftTable>): Applied {
  const next = clone(morphology);
  Object.assign(tableIn(next, tableId), changes);
  return { morphology: next };
}

function renameSlot(morphology: MorphologyDraft, slotId: string, name: string): Applied {
  const next = clone(morphology);
  const slot = slotIn(next, slotId);
  slot.name = name;
  return { morphology: next };
}

function moveSlot(morphology: MorphologyDraft, slotId: string, toIndex: number): Applied {
  const next = clone(morphology);
  const from = next.slots.findIndex(({ id }) => id === slotId);
  const [slot] = next.slots.splice(from, 1);
  next.slots.splice(clampIndex(toIndex, next.slots.length), 0, slot);
  return { morphology: next };
}

function moveTableInSlot(morphology: MorphologyDraft, tableId: string, toIndex: number): Applied {
  const next = clone(morphology);
  const { slot, index } = locationIn(next, tableId);
  const [table] = slot.tables.splice(index, 1);
  slot.tables.splice(clampIndex(toIndex, slot.tables.length), 0, table);
  return { morphology: next };
}

function takeTable(next: MorphologyDraft, tableId: string): DraftTable {
  const { slot, slotIndex, index, table } = locationIn(next, tableId);
  slot.tables.splice(index, 1);
  if (!slot.tables.length) next.slots.splice(slotIndex, 1);
  return table;
}

// Joining another slot appends to its end; the emptied source slot disappears.
function moveTableToSlot(morphology: MorphologyDraft, tableId: string, slotId: string): Applied {
  const next = clone(morphology);
  const table = takeTable(next, tableId);
  slotIn(next, slotId).tables.push(table);
  return { morphology: next };
}

function extractTableToOwnSlot(
  morphology: MorphologyDraft,
  tableId: string,
  { createId = defaultCreateId }: { createId?: CreateId } = {},
): Applied {
  const next = clone(morphology);
  const { slot, slotIndex, index } = locationIn(next, tableId);
  const [table] = slot.tables.splice(index, 1);
  next.slots.splice(slotIndex + 1, 0, newSlot([table], createId));
  return { morphology: next };
}

function deleteTable(morphology: MorphologyDraft, tableId: string): Rejected | (Applied & { undo: DeleteTableUndo }) {
  const children = childTableIds(morphology, tableId);
  if (children.length) return { error: { kind: "has_children", tableId, childTableIds: children } };
  const next = clone(morphology);
  const { slot, slotIndex, index, table } = locationIn(next, tableId);
  const { tables, ...slotFields } = slot;
  const undo: DeleteTableUndo = {
    type: "deleteTable",
    table,
    slot: slotFields,
    slotRemoved: tables.length === 1,
    slotIndex,
    previousSlotId: next.slots[slotIndex - 1]?.id || null,
    nextSlotId: next.slots[slotIndex + 1]?.id || null,
    index,
    previousTableId: tables[index - 1]?.id || null,
    nextTableId: tables[index + 1]?.id || null,
  };
  takeTable(next, tableId);
  return { morphology: next, undo };
}

function undoDeleteTable(next: MorphologyDraft, record: DeleteTableUndo): UndoReplay {
  if (findTable(next, record.table.id)) return { invalid: true };
  const slot = next.slots.find(({ id }) => id === record.slot.id);
  if (slot) {
    insertNearNeighbours(slot.tables, record.table, {
      previousId: record.previousTableId,
      nextId: record.nextTableId,
      index: record.index,
    });
  } else {
    insertNearNeighbours(next.slots, { ...record.slot, tables: [record.table] }, {
      previousId: record.previousSlotId,
      nextId: record.nextSlotId,
      index: record.slotIndex,
    });
  }
  return { focusTableId: record.table.id };
}

// ---- Rows and columns ---------------------------------------------------------

const AXIS_FIELDS = {
  rows: { prefix: "mrow", coordinate: "rowId", target: "targetRowId" },
  columns: { prefix: "mcol", coordinate: "columnId", target: "targetColumnId" },
} as const;

function insertAxisItem(
  morphology: MorphologyDraft,
  rootId: string,
  axis: MorphologyAxis,
  index: number,
  { createId = defaultCreateId }: { createId?: CreateId } = {},
): Applied & { itemId: string } {
  const next = clone(morphology);
  const root = axisRootIn(next, rootId);
  const item = { id: createId(AXIS_FIELDS[axis].prefix), label: "" };
  root[axis].splice(clampIndex(index, root[axis].length), 0, item);
  return { morphology: next, itemId: item.id };
}

function moveAxisItem(morphology: MorphologyDraft, rootId: string, axis: MorphologyAxis, itemId: string, toIndex: number): Applied {
  const next = clone(morphology);
  const items = axisRootIn(next, rootId)[axis];
  const [item] = items.splice(items.findIndex(({ id }) => id === itemId), 1);
  items.splice(clampIndex(toIndex, items.length), 0, item);
  return { morphology: next };
}

function setAxisLabel(morphology: MorphologyDraft, rootId: string, axis: MorphologyAxis, itemId: string, label: string): Applied {
  const next = clone(morphology);
  // The label input belongs to a row or column the root shows.
  axisRootIn(next, rootId)[axis].find(({ id }) => id === itemId)!.label = label;
  return { morphology: next };
}

// Removes a row or column from a root table together with the cells on it in the whole
// inheritance family, and drops references that pointed at it.
function removeAxisItem(
  morphology: MorphologyDraft,
  rootId: string,
  axis: MorphologyAxis,
  itemId: string,
): Rejected | (Applied & { undo: RemoveAxisUndo; clearedRootReferenceCount: number; clearedChildReferenceCount: number }) {
  const next = clone(morphology);
  const root = axisRootIn(next, rootId);
  if (root.inheritsFrom || root[axis].length === 1) {
    throw new RangeError("Morphology axes can only be removed from a root table and cannot be empty");
  }
  const { coordinate, target } = AXIS_FIELDS[axis];
  const removedCells: TableCellRecord[] = [];
  const clearedReferences: TableCellRecord[] = [];
  descendantTableIds(next, rootId).forEach((tableId) => {
    const table = tableIn(next, tableId);
    table.cells = table.cells.filter((cell) => {
      if (cell[coordinate] === itemId) {
        removedCells.push({ tableId, cell });
        return false;
      }
      if (cell.kind === "refer" && cell[target] === itemId) {
        clearedReferences.push({ tableId, cell });
        return false;
      }
      return true;
    });
  });
  const index = root[axis].findIndex(({ id }) => id === itemId);
  const [item] = root[axis].splice(index, 1);
  // Clearing a child's reference can expose a parent reference that closes a loop.
  const guarded = guardCycles(morphology, next, rootId);
  if (guarded.error) return guarded;
  return {
    morphology: next,
    undo: {
      type: "removeAxis",
      tableId: rootId,
      axis,
      item,
      index,
      previousId: root[axis][index - 1]?.id || null,
      nextId: root[axis][index]?.id || null,
      removedCells,
      clearedReferences,
    },
    clearedRootReferenceCount: clearedReferences.filter(({ tableId }) => tableId === rootId).length,
    clearedChildReferenceCount: clearedReferences.filter(({ tableId }) => tableId !== rootId).length,
  };
}

function undoRemoveAxis(next: MorphologyDraft, record: RemoveAxisUndo): UndoReplay {
  // A table without a parent holds the axes; the check below rejects any other table.
  const root = findTable(next, record.tableId) as DraftShape | null;
  if (!root || root.inheritsFrom || root[record.axis].some(({ id }) => id === record.item.id)) {
    return { invalid: true };
  }
  insertNearNeighbours(root[record.axis], record.item, record);
  const family = new Set(descendantTableIds(next, root.id));
  const rowIds = new Set(root.rows.map(({ id }) => id));
  const columnIds = new Set(root.columns.map(({ id }) => id));
  const inShape = (rowId: string, columnId: string) => rowIds.has(rowId) && columnIds.has(columnId);
  const restore = ({ tableId, cell }: TableCellRecord) => {
    if (!family.has(tableId) || !inShape(cell.rowId, cell.columnId)) return;
    if (cell.kind === "refer" && !inShape(cell.targetRowId, cell.targetColumnId)) return;
    const table = tableIn(next, tableId);
    // A coordinate edited since the removal keeps the newer record.
    if (table.cells.some(({ rowId, columnId }) => rowId === cell.rowId && columnId === cell.columnId)) return;
    table.cells.push(cell);
  };
  record.removedCells.forEach(restore);
  record.clearedReferences.forEach(restore);
  return { focusAxis: { tableId: root.id, axis: record.axis, itemId: record.item.id } };
}

// ---- Cells --------------------------------------------------------------------------

function ownCell(table: { cells: readonly MorphologyTemplateCell[] }, rowId: string, columnId: string): MorphologyTemplateCell | null {
  return table.cells.find((cell) => cell.rowId === rowId && cell.columnId === columnId) || null;
}

function writeCell(table: DraftTable, rowId: string, columnId: string, record: CellRecord | null): void {
  table.cells = table.cells.filter((cell) => cell.rowId !== rowId || cell.columnId !== columnId);
  if (record) table.cells.push({ rowId, columnId, ...record });
}

function referenceCycles(
  morphology: MorphologyDraft,
  tableIds: readonly string[] = allTables(morphology).map(({ id }) => id),
): ({ tableId: string } & CellCoordinate)[] {
  const resolver = createMorphologyResolver(morphology);
  return tableIds.flatMap((tableId) => {
    const cycle = findMorphologyReferenceCycle(resolver.templateCells(tableId));
    return cycle ? [{ tableId, rowId: cycle.rowId, columnId: cycle.columnId }] : [];
  });
}

// Each loop in each table, named by its table and member coordinates. `axisMaps` names the
// loops by the coordinates they will have after a remap.
function cycleSignatures(
  morphology: MorphologyDraft,
  tableIds: readonly string[],
  { rowIdMap, columnIdMap }: Partial<AxisMaps> = {},
): ({ tableId: string; signature: string } & CellCoordinate)[] {
  const resolver = createMorphologyResolver(morphology);
  return tableIds.flatMap((tableId) => findMorphologyReferenceCycles(resolver.templateCells(tableId)).map(({ cell, cells }) => ({
    tableId,
    rowId: cell.rowId,
    columnId: cell.columnId,
    signature: JSON.stringify([tableId, cells
      .map(({ rowId, columnId }) => morphologyCellKey(rowIdMap?.[rowId] ?? rowId, columnIdMap?.[columnId] ?? columnId))
      .sort()]),
  })));
}

// A change may keep or remove loops that already existed, but not close a new one.
function createdCycle(
  before: MorphologyDraft,
  after: MorphologyDraft,
  tableIds: readonly string[],
  axisMaps?: Partial<AxisMaps>,
): CycleError | null {
  const existing = new Set(cycleSignatures(before, tableIds.filter((id) => findTable(before, id)), axisMaps)
    .map(({ signature }) => signature));
  const created = cycleSignatures(after, tableIds).find(({ signature }) => !existing.has(signature));
  return created ? { kind: "cycle", tableId: created.tableId, rowId: created.rowId, columnId: created.columnId } : null;
}

// Reject a discrete change that closes a new loop in the table or its descendants.
function guardCycles(
  before: MorphologyDraft,
  after: MorphologyDraft,
  tableId: string,
  axisMaps?: Partial<AxisMaps>,
): Rejected<CycleError> | Applied {
  const error = createdCycle(before, after, descendantTableIds(after, tableId), axisMaps);
  return error ? { error } : { morphology: after };
}

// Text typed into a rule input: blank text removes the record. Typing never fails, so a
// loop revealed by clearing a child cell is reported by `referenceCycles()` instead.
function setRuleText(
  morphology: MorphologyDraft,
  tableId: string,
  rowId: string,
  columnId: string,
  sourceText: string,
): Applied & { cellEdits: CellEdits } {
  const next = clone(morphology);
  writeCell(tableIn(next, tableId), rowId, columnId, sourceText.trim() ? { kind: "rule", sourceText } : null);
  return { morphology: next, cellEdits: { tableId, cells: [{ rowId, columnId }] } };
}

// Menu operations on one cell: `record` is `{ kind: "absent" }`, `{ kind: "refer", ... }` or null.
function setCellRecord(
  morphology: MorphologyDraft,
  tableId: string,
  rowId: string,
  columnId: string,
  record: CellRecord | null,
): Rejected | (Applied & { cellEdits: CellEdits }) {
  const next = clone(morphology);
  writeCell(tableIn(next, tableId), rowId, columnId, record);
  const guarded = guardCycles(morphology, next, tableId);
  if (guarded.error) return guarded;
  return { morphology: next, cellEdits: { tableId, cells: [{ rowId, columnId }] } };
}

// "Whole row same as …" refers each cell of the row to the cell in the same column of
// `targetItemId`; columns work the same way across rows.
function fillAxisReferences(
  morphology: MorphologyDraft,
  tableId: string,
  axis: MorphologyAxis,
  itemId: string,
  targetItemId: string,
): Rejected | (Applied & { cellEdits: CellEdits; overwrittenCount: number; undo: FillAxisUndo | null }) {
  const next = clone(morphology);
  const table = tableIn(next, tableId);
  const shape = rootTable(next, tableId);
  const crossAxis = axis === "rows" ? shape.columns : shape.rows;
  const changes = crossAxis.map(({ id: crossId }): FillAxisChange => {
    const [rowId, columnId] = axis === "rows" ? [itemId, crossId] : [crossId, itemId];
    const [targetRowId, targetColumnId] = axis === "rows" ? [targetItemId, crossId] : [crossId, targetItemId];
    const previous = ownCell(table, rowId, columnId);
    const applied: CellRecord = { kind: "refer", targetRowId, targetColumnId };
    writeCell(table, rowId, columnId, applied);
    return { rowId, columnId, previous: previous && stripCoordinate(previous), applied };
  });
  const guarded = guardCycles(morphology, next, tableId);
  if (guarded.error) return guarded;
  const overwritten = changes.filter(({ previous }) => previous);
  return {
    morphology: next,
    cellEdits: { tableId, cells: changes },
    overwrittenCount: overwritten.length,
    undo: overwritten.length ? { type: "fillAxis", tableId, axis, itemId, targetItemId, changes } : null,
  };
}

function stripCoordinate({ rowId, columnId, ...record }: MorphologyTemplateCell): CellRecord {
  // The rest of one cell kind is that kind's record; TypeScript merges the union instead.
  return record as CellRecord;
}

function undoFillAxis(next: MorphologyDraft, record: FillAxisUndo): UndoReplay {
  const table = findTable(next, record.tableId);
  if (!table) return { invalid: true };
  record.changes.forEach(({ rowId, columnId, previous, applied }) => {
    const current = ownCell(table, rowId, columnId);
    if (current && sameJson(stripCoordinate(current), applied)) writeCell(table, rowId, columnId, previous);
  });
  return { focusTableId: table.id };
}

// ---- Inheritance --------------------------------------------------------------------

function parentChoices(morphology: MorphologyDraft, tableId: string): Map<string, ParentChoice> {
  const family = new Set(descendantTableIds(morphology, tableId));
  const resolver = createMorphologyResolver(morphology);
  const source = resolver.tableShape(tableId);
  const currentParent = tableIn(morphology, tableId).inheritsFrom;
  return new Map(allTables(morphology).map(({ id }): [string, ParentChoice] => {
    if (id === tableId) return [id, "self"];
    if (family.has(id)) return [id, "descendant"];
    if (id === currentParent) return [id, "current"];
    const target = resolver.tableShape(id);
    if (target.id === source.id) return [id, "same-chain"];
    const sameSize = target.rows.length === source.rows.length && target.columns.length === source.columns.length;
    return [id, sameSize ? "cross-chain" : "different-size"];
  }));
}

function changeParent(
  morphology: MorphologyDraft,
  tableId: string,
  parentId: string,
  lineage: AxisLineage,
): Rejected | (Applied & { family?: string[]; lineage?: AxisLineage }) {
  const next = clone(morphology);
  const table = tableIn(next, tableId);
  const resolver = createMorphologyResolver(morphology);
  const source = resolver.tableShape(tableId);
  const target = resolver.tableShape(parentId);
  table.inheritsFrom = parentId;
  if (source.id === target.id) return guardCycles(morphology, next, tableId);
  const family = descendantTableIds(next, tableId);
  const rowIdMap = Object.fromEntries(source.rows.map(({ id }, index) => [id, target.rows[index].id]));
  const columnIdMap = Object.fromEntries(source.columns.map(({ id }, index) => [id, target.columns[index].id]));
  delete table.rows;
  delete table.columns;
  family.forEach((id) => {
    const member = tableIn(next, id);
    member.cells = morphologyModel.remapMorphologyCells(member.cells, rowIdMap, columnIdMap);
  });
  const guarded = guardCycles(morphology, next, tableId, { rowIdMap, columnIdMap });
  if (guarded.error) return { error: { ...guarded.error, shape: target } };
  return { morphology: next, family, lineage: remapLineage(lineage, family, { rowIdMap, columnIdMap }) };
}

function originalAxisId(tableLineage: ReadonlyMap<string, string> | undefined, id: string): string | undefined {
  return tableLineage ? tableLineage.get(id) : id;
}

// Tables can share their current axes while carrying on different saved coordinates.
function remapLineage(lineage: AxisLineage, family: readonly string[], { rowIdMap, columnIdMap }: AxisMaps): AxisLineage {
  const next = new Map(lineage);
  const pairs = [...Object.entries(rowIdMap), ...Object.entries(columnIdMap)];
  family.forEach((tableId) => {
    const previous = lineage.get(tableId);
    const carried = new Map<string, string>();
    pairs.forEach(([before, after]) => {
      const original = originalAxisId(previous, before);
      if (original !== undefined) carried.set(after, original);
    });
    next.set(tableId, carried);
  });
  return next;
}

function detachTable(
  morphology: MorphologyDraft,
  tableId: string,
  lineage: AxisLineage,
  { createId = defaultCreateId }: { createId?: CreateId } = {},
): Rejected | (Applied & { family: string[]; lineage: AxisLineage }) {
  const family = descendantTableIds(morphology, tableId);
  const detached = morphologyModel.detachMorphologyTable(clone(morphology), tableId, createId);
  // detachMorphologyTable() copies each table with all its fields, so edited rule text stays.
  const next = detached.morphology as MorphologyDraft;
  const { detachment } = detached;
  const guarded = guardCycles(morphology, next, tableId, detachment);
  return guarded.error ? guarded : { morphology: next, family, lineage: remapLineage(lineage, family, detachment) };
}

// Records addressing the previous coordinates of a relocated branch no longer apply.
function undoSurvivesCoordinateChange(record: DraftUndo | null, family: readonly string[]): boolean {
  if (!record) return false;
  const ids = new Set<string | null>(family);
  if (record.type === "deleteTable") return !ids.has(record.table.inheritsFrom);
  if (ids.has(record.tableId)) return false;
  if (record.type === "removeAxis") {
    return ![...record.removedCells, ...record.clearedReferences].some(({ tableId }) => ids.has(tableId));
  }
  return true;
}

// ---- Undo ------------------------------------------------------------------------------

function undoAfterCellEdits(record: DraftUndo, { tableId, cells }: CellEdits): DraftUndo {
  if (record.type !== "removeAxis") return record;
  // A later edit can leave a cell empty again. Remove it from the restore list at edit time.
  const edited = new Set(cells.map(({ rowId, columnId }) => morphologyCellKey(rowId, columnId)));
  const clearedReferences = record.clearedReferences.filter(({ tableId: referenceTableId, cell }) =>
    referenceTableId !== tableId || !edited.has(morphologyCellKey(cell.rowId, cell.columnId)));
  return { ...record, clearedReferences };
}

function undoAfterCreateParent(record: DraftUndo, tableId: string, parentId: string): DraftUndo {
  if (record.type !== "removeAxis" || record.tableId !== tableId) return record;
  return { ...record, tableId: parentId };
}

// Applies the record to the current draft. `{ invalid }` means the record no longer fits
// the draft and should be dropped; `{ error }` (a loop) keeps both the draft and the record.
function applyUndo(
  morphology: MorphologyDraft,
  record: DraftUndo,
): { invalid: true } | Rejected<CycleError> | (Applied & UndoFocus) {
  const next = clone(morphology);
  const result = record.type === "deleteTable"
    ? undoDeleteTable(next, record)
    : record.type === "removeAxis" ? undoRemoveAxis(next, record) : undoFillAxis(next, record);
  if (result.invalid) return { invalid: true };
  const shapeProblem = coordinateProblems(next);
  if (shapeProblem) return { invalid: true };
  const created = createdCycle(morphology, next, allTables(next).map(({ id }) => id));
  if (created) return { error: created };
  return { morphology: next, ...result };
}

// Missing parents or cells outside their shape, which only a stale undo record can cause.
function coordinateProblems(
  morphology: MorphologyDraft,
): { tableId: string; reason: "missing_parent" | "coordinate_outside_shape" } | null {
  const tables = new Map(allTables(morphology).map((table) => [table.id, table]));
  for (const table of tables.values()) {
    if (table.inheritsFrom && !tables.has(table.inheritsFrom)) return { tableId: table.id, reason: "missing_parent" };
    const shape = rootTable(morphology, table.id);
    const rowIds = new Set(shape.rows.map(({ id }) => id));
    const columnIds = new Set(shape.columns.map(({ id }) => id));
    const outside = table.cells.find((cell) => !rowIds.has(cell.rowId) || !columnIds.has(cell.columnId)
      || (cell.kind === "refer" && (!rowIds.has(cell.targetRowId) || !columnIds.has(cell.targetColumnId))));
    if (outside) return { tableId: table.id, reason: "coordinate_outside_shape" };
  }
  return null;
}

// ---- Match rules ---------------------------------------------------------------------

// A rule row keeps its saved tag arrays until the user edits one of its inputs; an edited
// input stores its text in `allText` / `noneText` and is split only when collected.
function collectRuleRows(table: { matchRules: readonly DraftMatchRule[] }): RuleRow[] {
  return table.matchRules.map((rule, index) => {
    const all = rule.allText !== undefined ? tagModel.parseTagListText(rule.allText) : rule.all;
    const none = rule.noneText !== undefined ? tagModel.parseTagListText(rule.noneText) : rule.none;
    const empty = !all.length && !none.length;
    return { index, all, none, empty, error: empty ? "" : morphologyModel.morphologyMatchRuleError({ all, none }) };
  });
}

function ruleRowErrors(morphology: MorphologyDraft): { tableId: string; index: number; reason: RuleRow["error"] }[] {
  return allTables(morphology).flatMap((table) => collectRuleRows(table)
    .filter(({ error }) => error)
    .map(({ index, error }) => ({ tableId: table.id, index, reason: error })));
}

// For each table, which tables of its slot it covers: Y covers a rule row of X when one of
// Y's rows is strictly more specific. `full` means every rule row of X is covered.
function slotCoverage(slot: DraftSlot): Map<string, SlotCoverage[]> {
  const rules = new Map(slot.tables.map((table) => [
    table.id,
    collectRuleRows(table).filter(({ empty, error }) => !empty && !error),
  ]));
  // `rules` has an entry for every table of the slot.
  return new Map(slot.tables.map((table) => {
    const own = rules.get(table.id)!;
    const covered = slot.tables.filter(({ id }) => id !== table.id).flatMap((other): SlotCoverage[] => {
      const otherRows = rules.get(other.id)!;
      const rows = otherRows.filter((row) => own.some((rule) => morphologyModel.morphologyRuleMoreSpecific(rule, row)));
      return rows.length ? [{
        tableId: other.id,
        rowIndexes: rows.map(({ index }) => index),
        full: rows.length === otherRows.length,
      }] : [];
    });
    return [table.id, covered];
  }));
}

// ---- Saving -----------------------------------------------------------------------------

function morphologyForSave(morphology: MorphologyDraft): Morphology {
  return {
    functions: morphology.functions,
    slots: morphology.slots.map((slot) => ({
      ...slot,
      tables: slot.tables.map((table) => {
        const { rows, columns, ...rest } = table;
        return {
          ...rest,
          ...(table.inheritsFrom ? {} : { rows, columns }),
          matchRules: collectRuleRows(table).filter(({ empty }) => !empty).map(({ all, none }) => ({ all, none })),
        };
      }),
    })),
  };
}

function normalizedDraft(morphology: MorphologyDraft): Morphology {
  return morphologyModel.normalizeMorphology(morphologyForSave(morphology));
}

// Cells are keyed by coordinate, so their order in the array is not an edit.
function canonicalCells(morphology: Morphology): Morphology {
  return {
    ...morphology,
    slots: morphology.slots.map((slot) => ({
      ...slot,
      tables: slot.tables.map((table) => ({
        ...table,
        cells: [...table.cells].sort((left, right) => (
          left.rowId.localeCompare(right.rowId) || left.columnId.localeCompare(right.columnId)
        )),
      })),
    })),
  };
}

function draftIsDirty(morphology: MorphologyDraft, saved: Morphology, lineage?: AxisLineage): boolean {
  return !sameJson(canonicalCells(normalizedDraft(morphology)), canonicalCells(saved))
    || Boolean(lineage?.size && coordinateMappingsForSave(morphology, saved, lineage).length);
}

function savedAxisMapping(
  current: readonly MorphologyAxisItem[],
  savedItems: readonly MorphologyAxisItem[],
  tableLineage: ReadonlyMap<string, string> | undefined,
): Map<string, string> {
  const savedIds = new Set(savedItems.map(({ id }) => id));
  const mapping = new Map<string, string>();
  for (const { id } of current) {
    const original = originalAxisId(tableLineage, id);
    if (original !== undefined && savedIds.has(original)) mapping.set(original, id);
  }
  return mapping;
}

function matchesAxisIds(
  mapping: ReadonlyMap<string, string>,
  before: readonly MorphologyAxisItem[],
  current: readonly MorphologyAxisItem[],
): boolean {
  const currentIds = new Set(current.map(({ id }) => id));
  return before.every(({ id }) => mapping.get(id) === (currentIds.has(id) ? id : undefined));
}

function coordinateMappingsForSave(morphology: MorphologyDraft, saved: Morphology, lineage: AxisLineage): CoordinateMapping[] {
  const savedTables = new Map(allTables(saved).map((table) => [table.id, table]));
  const savedResolver = createMorphologyResolver(saved);
  const resolver = createMorphologyResolver(morphology);
  return allTables(morphology).flatMap(({ id }): CoordinateMapping[] => {
    const previous = savedTables.get(id);
    if (!previous) return [];
    const before = savedResolver.tableShape(id);
    const after = resolver.tableShape(id);
    const tableLineage = lineage.get(id);
    if (!tableLineage && before.id === after.id) return [];
    const rows = savedAxisMapping(after.rows, before.rows, tableLineage);
    const columns = savedAxisMapping(after.columns, before.columns, tableLineage);
    // Inserting a root above a table can carry over axes without remapping their IDs.
    if (!tableLineage && (rows.size || columns.size)) return [];
    if (before.id === after.id && matchesAxisIds(rows, before.rows, after.rows)
      && matchesAxisIds(columns, before.columns, after.columns)) return [];
    return [{
      tableId: id,
      expectedUpdatedAt: previous.updatedAt,
      rowIdMap: Object.fromEntries(rows),
      columnIdMap: Object.fromEntries(columns),
    }];
  });
}

// Saved template references that the draft dropped because their target row or column is gone.
function clearedTemplateReferenceCount(saved: Morphology, morphology: MorphologyDraft, lineage: AxisLineage = new Map()): number {
  let count = 0;
  allTables(saved).forEach((savedTable) => {
    const table = findTable(morphology, savedTable.id);
    if (!table) return;
    const shape = rootTable(morphology, table.id);
    const tableLineage = lineage.get(table.id);
    const rowIds = new Set(shape.rows.map(({ id }) => originalAxisId(tableLineage, id)));
    const columnIds = new Set(shape.columns.map(({ id }) => originalAxisId(tableLineage, id)));
    savedTable.cells.forEach((cell) => {
      if (cell.kind === "refer" && rowIds.has(cell.rowId) && columnIds.has(cell.columnId)
        && (!rowIds.has(cell.targetRowId) || !columnIds.has(cell.targetColumnId))) {
        count += 1;
      }
    });
  });
  return count;
}

export {
  allTables,
  applyUndo,
  changeParent,
  childTableIds,
  clearedTemplateReferenceCount,
  collectRuleRows,
  coordinateMappingsForSave,
  createChildTable,
  createParentTable,
  createTable,
  deleteTable,
  descendantTableIds,
  detachTable,
  draftIsDirty,
  extractTableToOwnSlot,
  fillAxisReferences,
  findTable,
  insertAxisItem,
  locateTable,
  morphologyCellKey,
  morphologyForSave,
  moveAxisItem,
  moveSlot,
  moveTableInSlot,
  moveTableToSlot,
  normalizedDraft,
  ownCell,
  parentChoices,
  referenceCycles,
  removeAxisItem,
  renameSlot,
  rootTable,
  ruleRowErrors,
  setAxisLabel,
  setCellRecord,
  setRuleText,
  slotCoverage,
  undoAfterCellEdits,
  undoAfterCreateParent,
  undoSurvivesCoordinateChange,
  updateTable,
};
