import { apiError } from "./api-error.mts";
import { ensureEntityId } from "./dictionary-data-model.mts";
import { isPlainRecord } from "./plain-record.mts";
import {
  createMorphologyResolver,
  findMorphologyReferenceCycle,
  morphologyCellKey,
  morphologyMatchRuleError,
  normalizeMorphology,
  normalizeMorphologyMatchTags,
  validateMorphologyFunctionUsage,
  validateMorphologyReferenceSyntax,
  type AssignmentSlot, type EntryMorphologyInput, type Morphology, type MorphologyInput, type MorphologyMatchRule,
  type MorphologyResolver, type MorphologyTable, type MorphologyTemplateCell,
} from "./morphology-model.mts";

type Row = Record<string, unknown>;
type Axis = "rows" | "columns";
type AxisIds = Map<string, { tableId: unknown; axis: Axis }>;
type Shape = { rowIds: Set<string>; columnIds: Set<string> };
type TableFields = ReadonlyMap<string, readonly string[]>;
type RawEntry = { id?: unknown; morphologyMode?: unknown; morphologyTables?: unknown };
export type EntryMorphologyValidator = (entry: RawEntry) => asserts entry is RawEntry & EntryMorphologyInput;

function usableId(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function optionalStrings(record: Row, names: readonly string[]) {
  return names.every((name) => record[name] === undefined || typeof record[name] === "string");
}

function isTagList(value: unknown) {
  return value === undefined || typeof value === "string"
    || (Array.isArray(value) && value.every((item) => typeof item === "string"));
}

function invalid(code: string, details: Row): never {
  throw apiError("Invalid morphology data", 400, code, details);
}

function normalizeRule(rule: unknown, tableId: unknown, row: number): MorphologyMatchRule {
  function fail(reason: string): never {
    return invalid("invalid_morphology_match_rule", { tableId, row, reason });
  }
  if (!isPlainRecord(rule) || !isTagList(rule.all) || !isTagList(rule.none)) fail("invalid_tag_list");
  const tags = {
    all: normalizeMorphologyMatchTags(rule.all),
    none: normalizeMorphologyMatchTags(rule.none),
  };
  const reason = morphologyMatchRuleError(tags);
  if (reason) fail(reason);
  return tags;
}

function assertSlotTables(slot: unknown): asserts slot is Row & { tables: unknown[] } {
  if (!isPlainRecord(slot) || !Array.isArray(slot.tables) || !slot.tables.length) {
    invalid("invalid_morphology_slot", { slotId: isPlainRecord(slot) ? slot.id : undefined, reason: "empty_slot" });
  }
}

function rawRules(table: Row): unknown[] {
  const rules = table.matchRules === undefined ? [] : table.matchRules;
  if (!Array.isArray(rules)) invalid("invalid_morphology_match_rule", { tableId: table.id, reason: "invalid_rules" });
  return rules;
}

// Slots and tables share one ID space with each other (and with the rest of the dictionary).
function entityIdRecorder(duplicateIdCode: string) {
  const entityTypes = new Map<string, string>();
  return (id: string, type: string) => {
    const previous = entityTypes.get(id);
    if (previous !== undefined) {
      throw apiError("Duplicate morphology entity ID", 409, duplicateIdCode, {
        duplicates: [{ id, types: [...new Set([previous, type])] }],
      });
    }
    entityTypes.set(id, type);
  };
}

function assertAxis(items: unknown, axis: Axis, tableId: unknown, axisIds: AxisIds) {
  function fail(reason: string, id?: string): never {
    return invalid("invalid_morphology_shape", { tableId, axis, reason, ...(id ? { id } : {}) });
  }
  if (!Array.isArray(items) || !items.length) fail("empty_axis");
  items.forEach((item: unknown) => {
    if (!isPlainRecord(item) || !usableId(item.id)) fail("invalid_axis_id");
    if (!optionalStrings(item, ["label"])) fail("invalid_axis_label", item.id);
    const id = item.id.trim();
    if (axisIds.has(id)) fail("duplicate_axis_id", id);
    axisIds.set(id, { tableId, axis });
  });
}

function assertCellRecords(
  records: unknown, tableId: unknown, allowedFields: TableFields, code: string, shape?: Shape,
) {
  if (records === undefined) return;
  if (!Array.isArray(records)) invalid(code, { tableId, reason: "invalid_records" });
  const seen = new Set<string>();
  records.forEach((item: unknown) => {
    const record = isPlainRecord(item) ? item : undefined;
    const rowId = typeof record?.rowId === "string" ? record.rowId.trim() : "";
    const columnId = typeof record?.columnId === "string" ? record.columnId.trim() : "";
    function fail(reason: string): never {
      return invalid(code, { tableId, rowId, columnId, reason });
    }
    if (!record || !rowId || !columnId) fail("invalid_coordinate");
    const fields = typeof record.kind === "string" ? allowedFields.get(record.kind) : undefined;
    if (!fields || Object.keys(record).some(key =>
      key !== "rowId" && key !== "columnId" && key !== "kind" && !fields.includes(key))
      || fields.some(key => typeof record[key] !== "string" || (key === "value" && !record[key].trim()))) {
      fail("invalid_kind_fields");
    }
    const key = morphologyCellKey(rowId, columnId);
    if (seen.has(key)) fail("duplicate_coordinate");
    seen.add(key);
    if (shape && (!shape.rowIds.has(rowId) || !shape.columnIds.has(columnId))) {
      fail("coordinate_outside_shape");
    }
  });
}

const TEMPLATE_FIELDS = new Map([
  ["rule", ["sourceText"]],
  ["absent", []],
  ["refer", ["targetRowId", "targetColumnId"]],
]);
const OVERRIDE_FIELDS = new Map([
  ["form", ["value"]],
  ["absent", []],
]);

function assertTemplateInput(morphology: unknown): asserts morphology is MorphologyInput {
  if (!isPlainRecord(morphology) || Object.hasOwn(morphology, "templateGroups") || Object.hasOwn(morphology, "tables")
    || (morphology.functions !== undefined && (!isPlainRecord(morphology.functions)
      || !isTagList(morphology.functions.leftV) || !isTagList(morphology.functions.rightV)))) {
    invalid("invalid_morphology_payload", { reason: "invalid_module" });
  }
  const slots = morphology.slots === undefined ? [] : morphology.slots;
  if (!Array.isArray(slots)) invalid("invalid_morphology_slot", { reason: "invalid_slots" });
  const axisIds: AxisIds = new Map();
  const entityIds = new Set<string>();
  slots.forEach((slot: unknown) => {
    assertSlotTables(slot);
    if (!optionalStrings(slot, ["id", "name", "createdAt", "updatedAt"])) {
      invalid("invalid_morphology_slot", { slotId: slot.id, reason: "invalid_slot_fields" });
    }
    if (usableId(slot.id)) entityIds.add(slot.id.trim());
    slot.tables.forEach((table) => {
      if (!isPlainRecord(table) || !optionalStrings(table, ["id", "title", "notes", "createdAt", "updatedAt"])) {
        invalid("invalid_morphology_payload", { slotId: slot.id, reason: "invalid_table" });
      }
      const tableId = table.id;
      if (usableId(tableId)) entityIds.add(tableId.trim());
      rawRules(table).forEach((rule, row) => normalizeRule(rule, tableId, row + 1));
      if (table.inheritsFrom != null && !usableId(table.inheritsFrom)) {
        invalid("invalid_morphology_inheritance", { tableId, reason: "invalid_parent" });
      }
      if (table.inheritsFrom) {
        if (Object.hasOwn(table, "rows") || Object.hasOwn(table, "columns")) {
          invalid("invalid_morphology_inheritance", { tableId, reason: "child_has_shape" });
        }
      } else {
        assertAxis(table.rows, "rows", tableId, axisIds);
        assertAxis(table.columns, "columns", tableId, axisIds);
      }
      assertCellRecords(table.cells, tableId, TEMPLATE_FIELDS, "invalid_morphology_cell");
    });
  });
  axisIds.forEach(({ tableId, axis }, id) => {
    if (entityIds.has(id)) invalid("invalid_morphology_shape", { tableId, axis, id, reason: "duplicate_axis_id" });
  });
}

function assertInheritance(morphology: Morphology, previous: Morphology | undefined, duplicateIdCode: string) {
  const record = entityIdRecorder(duplicateIdCode);
  const tables = new Map<string, MorphologyTable>();
  morphology.slots.forEach((slot) => {
    record(slot.id, "morphologySlot");
    slot.tables.forEach((table) => {
      record(table.id, "morphologyTemplateTable");
      tables.set(table.id, table);
    });
  });
  const previousIds = new Set(previous?.slots.flatMap((slot) => slot.tables.map(({ id }) => id)));
  const missingParents = new Map<string, string[]>();
  for (const table of tables.values()) {
    if (!table.inheritsFrom || tables.has(table.inheritsFrom)) continue;
    if (!previousIds.has(table.inheritsFrom)) {
      invalid("invalid_morphology_inheritance", { tableId: table.id, reason: "unknown_parent" });
    }
    const children = missingParents.get(table.inheritsFrom);
    if (children) children.push(table.id);
    else missingParents.set(table.inheritsFrom, [table.id]);
  }
  for (const [tableId, childTableIds] of missingParents) {
    throw apiError("Morphology table is still inherited", 409, "morphology_table_has_children", { tableId, childTableIds });
  }
  const checked = new Set<string>();
  for (const table of tables.values()) {
    const chain = new Set<string>();
    let current: MorphologyTable | undefined = table;
    while (current && !checked.has(current.id)) {
      if (chain.has(current.id)) invalid("invalid_morphology_inheritance", { tableId: table.id, reason: "inheritance_cycle" });
      chain.add(current.id);
      current = current.inheritsFrom ? tables.get(current.inheritsFrom) : undefined;
    }
    chain.forEach((id) => checked.add(id));
  }
  return tables;
}

function shapeLookup(resolver: MorphologyResolver) {
  const byRoot = new Map<string, Shape>();
  return (tableId: string) => {
    const shape = resolver.tableShape(tableId);
    if (!byRoot.has(shape.id)) {
      byRoot.set(shape.id, {
        rowIds: new Set(shape.rows.map(({ id }) => id)),
        columnIds: new Set(shape.columns.map(({ id }) => id)),
      });
    }
    return byRoot.get(shape.id)!;
  };
}

function assertCellCoordinates(table: MorphologyTable, shape: Shape) {
  table.cells.forEach((cell) => {
    const { rowId, columnId } = cell;
    const fail = (reason: string) => invalid("invalid_morphology_cell", { tableId: table.id, rowId, columnId, reason });
    if (!shape.rowIds.has(rowId) || !shape.columnIds.has(columnId)) fail("coordinate_outside_shape");
    if (cell.kind === "refer") {
      const { targetRowId, targetColumnId } = cell;
      if (!shape.rowIds.has(targetRowId) || !shape.columnIds.has(targetColumnId)) fail("target_outside_shape");
      if (rowId === targetRowId && columnId === targetColumnId) fail("self_reference");
    }
  });
}

function assertAcyclicReferences(tableId: string, cells: ReadonlyMap<string, MorphologyTemplateCell>) {
  const cycle = findMorphologyReferenceCycle(cells);
  if (cycle) {
    invalid("invalid_morphology_cell", { tableId, rowId: cycle.rowId, columnId: cycle.columnId, reason: "reference_cycle" });
  }
}

function normalizeMorphologyInput(
  morphology: unknown = {},
  { previous, duplicateIdCode = "duplicate_entity_ids_scoped" }: { previous?: Morphology; duplicateIdCode?: string } = {},
) {
  assertTemplateInput(morphology);
  // Check coordinates before blank rules are dropped by normalization.
  const normalized = normalizeMorphology(morphology, { ensureEntityId, keepBlankRules: true });
  const tables = assertInheritance(normalized, previous, duplicateIdCode);
  const resolver = createMorphologyResolver(normalized);
  const shapeFor = shapeLookup(resolver);
  tables.forEach((table) => {
    assertCellCoordinates(table, shapeFor(table.id));
    table.cells = table.cells.filter((cell) => cell.kind !== "rule" || cell.sourceText);
  });
  tables.forEach((table) => assertAcyclicReferences(table.id, resolver.templateCells(table.id)));
  const syntaxErrors = validateMorphologyReferenceSyntax(normalized);
  const functionErrors = validateMorphologyFunctionUsage(normalized);
  if (syntaxErrors.length || functionErrors.length) {
    throw apiError("Invalid morphology payload", 400, "invalid_morphology_payload", { syntaxErrors, functionErrors });
  }
  return normalized;
}

// The part of a morphology module that decides automatic assignment: slots, table IDs and
// match rules, checked with the same codes as a save. Other fields are ignored. Unlike a save,
// every slot and table needs an ID, since the preview reports results by ID.
function normalizeMorphologyAssignmentInput(input: unknown): { slots: AssignmentSlot[] } {
  if (!isPlainRecord(input)) invalid("invalid_morphology_payload", { reason: "invalid_module" });
  const slots = input.slots === undefined ? [] : input.slots;
  if (!Array.isArray(slots)) invalid("invalid_morphology_slot", { reason: "invalid_slots" });
  const record = entityIdRecorder("duplicate_entity_ids_scoped");
  return {
    slots: slots.map((slot: unknown) => {
      assertSlotTables(slot);
      if (!optionalStrings(slot, ["id"])) {
        invalid("invalid_morphology_slot", { slotId: slot.id, reason: "invalid_slot_fields" });
      }
      if (!usableId(slot.id)) invalid("invalid_morphology_payload", { reason: "missing_slot_id" });
      const slotId = slot.id.trim();
      record(slotId, "morphologySlot");
      return {
        id: slotId,
        tables: slot.tables.map((table) => {
          if (!isPlainRecord(table) || !optionalStrings(table, ["id"])) {
            invalid("invalid_morphology_payload", { slotId, reason: "invalid_table" });
          }
          if (!usableId(table.id)) invalid("invalid_morphology_payload", { slotId, reason: "missing_table_id" });
          const matchRules = rawRules(table).map((rule, row) => normalizeRule(rule, table.id, row + 1));
          const tableId = table.id.trim();
          record(tableId, "morphologyTemplateTable");
          return { id: tableId, matchRules };
        }),
      };
    }),
  };
}

function createEntryMorphologyValidator(morphology: Morphology): EntryMorphologyValidator {
  const shapeFor = shapeLookup(createMorphologyResolver(morphology));
  const tableIds = new Set(morphology.slots.flatMap((slot) => slot.tables.map(({ id }) => id)));
  return (entry: RawEntry) => {
    const { morphologyMode, morphologyTables } = entry;
    if (Object.hasOwn(entry, "morphologyGroups") || Object.hasOwn(entry, "morphology")
      || (morphologyMode !== undefined && morphologyMode !== "auto" && morphologyMode !== "manual")
      || (morphologyTables !== undefined && !Array.isArray(morphologyTables))) {
      invalid("invalid_entry_morphology", { entryId: entry.id, reason: "invalid_entry_morphology" });
    }
    const seen = new Set<string>();
    morphologyTables?.forEach((item: unknown) => {
      const table = isPlainRecord(item) ? item : undefined;
      const tableId = table && usableId(table.tableId) ? table.tableId.trim() : "";
      if (!table || !tableIds.has(tableId) || seen.has(tableId)) {
        invalid("invalid_entry_morphology", {
          entryId: entry.id, tableId, reason: seen.has(tableId) ? "duplicate_table" : "unknown_table",
        });
      }
      if (!optionalStrings(table, ["notes", "createdAt", "updatedAt"])) {
        invalid("invalid_entry_morphology", { entryId: entry.id, tableId, reason: "invalid_table_fields" });
      }
      seen.add(tableId);
      assertCellRecords(table.overrides, tableId, OVERRIDE_FIELDS, "invalid_morphology_override", shapeFor(tableId));
    });
  };
}

// Canonical form of a deletion summary, or "" when the confirmation is malformed.
export function morphologyReferenceSummaryKey(summary: unknown) {
  const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0;
  const optionalId = (value: unknown) => value === undefined || (typeof value === "string" && Boolean(value));
  if (!isPlainRecord(summary) || !count(summary.referenceCount) || !Array.isArray(summary.targets)) {
    return "";
  }
  const targets: string[] = [];
  for (const target of summary.targets) {
    if (!isPlainRecord(target) || typeof target.tableId !== "string" || !target.tableId
      || !optionalId(target.rowId) || !optionalId(target.columnId) || !count(target.entryCount)) {
      return "";
    }
    targets.push(JSON.stringify([target.tableId, target.rowId || "", target.columnId || "", target.entryCount]));
  }
  return JSON.stringify([summary.referenceCount, targets.sort()]);
}

export { createEntryMorphologyValidator, normalizeMorphologyAssignmentInput, normalizeMorphologyInput };
