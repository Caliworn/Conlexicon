#!/usr/bin/env node
import { required } from "./test-assertions.mts";
// Template page draft operations: rows, columns, cells, inheritance, undo and the save payload.
import assert from "node:assert/strict";
import * as draftModel from "../lib/morphology-draft-model.mts";
import { createMorphologyResolver, normalizeMorphology, type MorphologyTemplateCell } from "../lib/morphology-model.mts";

let counter = 0;
const createId = (prefix: string) => `${prefix}-${(counter += 1)}`;
const options = { createId };
type Draft = draftModel.MorphologyDraft;

const findTable = (draft: Draft, tableId: string) => required(draftModel.findTable(draft, tableId));
const cellsOf = (draft: Draft, tableId: string) => findTable(draft, tableId).cells;
const own = (draft: Draft, tableId: string, rowId: string, columnId: string) =>
  draftModel.ownCell(findTable(draft, tableId), rowId, columnId);
const rule = (sourceText: string) => ({ kind: "rule" as const, sourceText });

function ruleText(cell: MorphologyTemplateCell | null) {
  assert.ok(cell?.kind === "rule");
  return cell.sourceText;
}

function applied<T extends object>(result: T) {
  const succeeded = (value: T): value is Extract<T, { morphology: Draft }> =>
    "morphology" in value && !!value.morphology;
  assert.ok(succeeded(result), "Expected draft operation to succeed");
  return result;
}

function baseMorphology() {
  const root = {
    id: "root", title: "Root", notes: "", inheritsFrom: null,
    matchRules: [{ all: ["n"], none: [] }],
    rows: [{ id: "r1", label: "nom" }, { id: "r2", label: "acc" }, { id: "r3", label: "gen" }],
    columns: [{ id: "c1", label: "sg" }, { id: "c2", label: "pl" }],
    cells: [
      { rowId: "r1", columnId: "c1", ...rule("{}") },
      { rowId: "r3", columnId: "c1", ...rule("{}-s") },
      { rowId: "r2", columnId: "c1", kind: "refer" as const, targetRowId: "r3", targetColumnId: "c1" },
    ],
  };
  const child = {
    id: "child", title: "Child", notes: "", inheritsFrom: "root",
    matchRules: [{ all: ["n", "irr"], none: [] }],
    cells: [{ rowId: "r3", columnId: "c2", kind: "absent" as const }],
  };
  const other = {
    id: "other", title: "Other", notes: "", inheritsFrom: null,
    matchRules: [{ all: ["n"], none: [] }, { all: ["archaic"], none: [] }],
    rows: [{ id: "o1", label: "" }], columns: [{ id: "oc1", label: "" }], cells: [],
  };
  return normalizeMorphology({
    functions: {},
    slots: [
      { id: "s1", name: "", tables: [root, child, other] },
      { id: "s2", name: "", tables: [{ ...other, id: "lonely", rows: [{ id: "l1" }], columns: [{ id: "lc1" }] }] },
    ],
  });
}

function checkAxisRemovalUndo() {
  const saved = baseMorphology();
  findTable(saved, "child").cells.push({ ...required(own(saved, "root", "r2", "c1")) });
  const removal = applied(draftModel.removeAxisItem(saved, "root", "rows", "r3"));
  assert.equal(removal.clearedRootReferenceCount, 1, "acc→gen reference is cleared with the gen row");
  assert.equal(own(removal.morphology, "root", "r2", "c1"), null, "a cleared root reference becomes unfilled");
  assert.deepEqual(cellsOf(removal.morphology, "child"), [], "child cells on the removed row go too");

  // Unrelated edits after the removal survive the undo; a re-edited reference cell keeps the edit.
  const elsewhere = draftModel.setRuleText(removal.morphology, "root", "r1", "c2", "{}-i");
  const edited = draftModel.setRuleText(elsewhere.morphology, "root", "r2", "c1", "{}-m");
  assert.ok(!draftModel.draftIsDirty(applied(draftModel.applyUndo(removal.morphology, removal.undo)).morphology, saved),
    "undoing the only change leaves nothing to save, whatever order the cells come back in");
  const afterElsewhere = draftModel.undoAfterCellEdits(removal.undo, elsewhere.cellEdits);
  const afterEdit = draftModel.undoAfterCellEdits(afterElsewhere, edited.cellEdits);
  const undone = applied(draftModel.applyUndo(edited.morphology, afterEdit));
  assert.deepEqual(required(undone.morphology.slots[0].tables[0].rows).map(({ id }) => id), ["r1", "r2", "r3"]);
  assert.equal(ruleText(own(undone.morphology, "root", "r1", "c2")), "{}-i", "edits elsewhere are kept");
  assert.equal(ruleText(own(undone.morphology, "root", "r2", "c1")), "{}-m", "a re-edited reference cell is not overwritten");
  assert.equal(ruleText(own(undone.morphology, "root", "r3", "c1")), "{}-s");
  assert.equal(required(own(undone.morphology, "child", "r3", "c2")).kind, "absent");

  const cleared = applied(draftModel.setCellRecord(edited.morphology, "root", "r2", "c1", null));
  const afterClear = draftModel.undoAfterCellEdits(afterEdit, cleared.cellEdits);
  const undoneAfterClear = applied(draftModel.applyUndo(cleared.morphology, afterClear)).morphology;
  assert.equal(own(undoneAfterClear, "root", "r2", "c1"), null, "a cell deliberately emptied after removal stays empty");
  assert.deepEqual(own(undoneAfterClear, "child", "r2", "c1"), own(saved, "child", "r2", "c1"),
    "an untouched reference at the same coordinate in a different table is restored");

  // An empty saved row is still removable and restorable.
  const emptyRow = applied(draftModel.removeAxisItem(saved, "root", "columns", "c2"));
  assert.deepEqual(required(applied(draftModel.applyUndo(emptyRow.morphology, emptyRow.undo)).morphology.slots[0].tables[0].columns).map(({ id }) => id), ["c1", "c2"]);

  // Inserting next to a neighbour that was moved still finds it.
  const moved = draftModel.moveAxisItem(removal.morphology, "root", "rows", "r1", 1).morphology;
  const restored = applied(draftModel.applyUndo(moved, removal.undo)).morphology;
  assert.deepEqual(required(findTable(restored, "root").rows).map(({ id }) => id), ["r2", "r3", "r1"],
    "without a next neighbour the row returns right after its previous one");
}

function checkUndoCycleConflict() {
  const saved = baseMorphology();
  const removal = applied(draftModel.removeAxisItem(saved, "root", "rows", "r3"));
  // nom now refers to acc, whose old record (→ gen) comes back with the row; a restored
  // gen → nom record would then close nom → acc → gen → nom.
  let draft = applied(draftModel.setCellRecord(removal.morphology, "root", "r1", "c1", { kind: "refer" as const, targetRowId: "r2", targetColumnId: "c1" })).morphology;
  const fill = draftModel.insertAxisItem(draft, "root", "rows", 3, options);
  draft = fill.morphology;
  const result = draftModel.applyUndo(draft, {
    ...removal.undo,
    removedCells: [{ tableId: "root", cell: { rowId: "r3", columnId: "c1", kind: "refer" as const, targetRowId: "r1", targetColumnId: "c1" } }],
  });
  assert.ok("error" in result);
  assert.equal(result.error?.kind, "cycle", "an undo that closes a loop reports the conflict and changes nothing");
}

// Parent B → A; child A → B and B → C, plus a loop D ↔ E the child already had.
function axisRemovalCycleMorphology({ existingLoop }: { existingLoop: boolean }) {
  const refer = (rowId: string, targetRowId: string) => ({ rowId, columnId: "c1", kind: "refer" as const, targetRowId, targetColumnId: "c1" });
  return normalizeMorphology({
    functions: {},
    slots: [{ id: "s1", name: "", tables: [
      {
        id: "root", title: "", notes: "", inheritsFrom: null, matchRules: [],
        rows: ["A", "B", "C", "D", "E"].map((id) => ({ id, label: id })), columns: [{ id: "c1", label: "" }],
        cells: [refer("B", "A")],
      },
      {
        id: "child", title: "", notes: "", inheritsFrom: "root", matchRules: [],
        cells: [refer("A", "B"), refer("B", "C"), ...(existingLoop ? [refer("D", "E"), refer("E", "D")] : [])],
      },
    ] }],
  });
}

function checkAxisRemovalCycles() {
  for (const existingLoop of [false, true]) {
    const draft = axisRemovalCycleMorphology({ existingLoop });
    const removal = draftModel.removeAxisItem(draft, "root", "rows", "C");
    assert.ok(removal.error);
    assert.equal(removal.error?.kind, "cycle", `removing C exposes B → A and closes A ↔ B (existing loop: ${existingLoop})`);
    assert.equal(removal.error.tableId, "child");
    assert.ok(["A", "B"].includes(removal.error.rowId));
  }
  const loopRemoval = draftModel.removeAxisItem(axisRemovalCycleMorphology({ existingLoop: true }), "root", "rows", "E");
  assert.ok(!loopRemoval.error, "a removal that breaks an existing loop is allowed");
  assert.deepEqual(draftModel.referenceCycles(loopRemoval.morphology), []);
}

function checkTableDeletionUndo() {
  const saved = baseMorphology();
  assert.equal(draftModel.deleteTable(saved, "root").error?.kind, "has_children");
  const deleted = applied(draftModel.deleteTable(saved, "lonely"));
  assert.equal(deleted.morphology.slots.length, 1, "removing a slot's only table removes the slot");
  const moved = draftModel.createTable(deleted.morphology, options).morphology;
  const undone = applied(draftModel.applyUndo(moved, deleted.undo)).morphology;
  assert.deepEqual(undone.slots.map(({ id }) => id).slice(0, 2), ["s1", "s2"], "slot and table come back in place");
  assert.equal(undone.slots[1].tables[0].id, "lonely");

  const inSlot = applied(draftModel.deleteTable(saved, "other"));
  const elsewhere = draftModel.moveTableToSlot(inSlot.morphology, "child", "s2").morphology;
  const back = applied(draftModel.applyUndo(elsewhere, inSlot.undo)).morphology;
  assert.deepEqual(back.slots[0].tables.map(({ id }) => id), ["root", "other"]);
  assert.deepEqual(back.slots[1].tables.map(({ id }) => id), ["lonely", "child"], "tables moved later keep their place");
}

function checkFillAndCells() {
  const saved = baseMorphology();
  const fill = applied(draftModel.fillAxisReferences(saved, "root", "rows", "r1", "r3"));
  assert.equal(fill.overwrittenCount, 1);
  assert.deepEqual(own(fill.morphology, "root", "r1", "c2"), { rowId: "r1", columnId: "c2", kind: "refer" as const, targetRowId: "r3", targetColumnId: "c2" });
  const reedited = draftModel.setRuleText(fill.morphology, "root", "r1", "c2", "{}-x").morphology;
  const undone = applied(draftModel.applyUndo(reedited, required(fill.undo))).morphology;
  assert.equal(ruleText(own(undone, "root", "r1", "c1")), "{}", "overwritten records come back");
  assert.equal(ruleText(own(undone, "root", "r1", "c2")), "{}-x", "cells edited after the fill are left alone");
  assert.equal(applied(draftModel.fillAxisReferences(saved, "root", "columns", "c2", "c1")).undo, null,
    "a fill over unfilled cells only leaves nothing to undo");

  const loop = draftModel.setCellRecord(saved, "root", "r3", "c1", { kind: "refer" as const, targetRowId: "r2", targetColumnId: "c1" });
  assert.ok(loop.error);
  assert.equal(loop.error.kind, "cycle");
  assert.equal(loop.error.tableId, "root");

  // A child's own record hides a parent reference; clearing it by menu is refused, typing is not.
  assert.equal(draftModel.setCellRecord(saved, "child", "r3", "c1", { kind: "refer" as const, targetRowId: "r2", targetColumnId: "c1" }).error?.kind,
    "cycle", "child gen → inherited acc → gen loops only once inheritance is applied");
  let risk = applied(draftModel.setCellRecord(saved, "root", "r3", "c2", { kind: "refer" as const, targetRowId: "r1", targetColumnId: "c2" })).morphology;
  risk = draftModel.setRuleText(risk, "child", "r3", "c2", "{}-c").morphology;
  risk = applied(draftModel.setCellRecord(risk, "child", "r1", "c2", { kind: "refer" as const, targetRowId: "r3", targetColumnId: "c2" })).morphology;
  assert.equal(draftModel.setCellRecord(risk, "child", "r3", "c2", null).error?.kind, "cycle", "restoring inheritance by menu is refused");
  const typed = draftModel.setRuleText(risk, "child", "r3", "c2", "  ").morphology;
  assert.deepEqual(draftModel.referenceCycles(typed).map(({ tableId }) => tableId), ["child"], "typing is kept and the loop is reported");
}

function checkInheritanceAndDetachment() {
  const saved = baseMorphology();
  const withGrandchild = draftModel.createChildTable(saved, "child", options);
  const grandchildId = withGrandchild.tableId;
  const childChoices = draftModel.parentChoices(withGrandchild.morphology, "child");
  assert.equal(childChoices.get("root"), "current");
  assert.equal(childChoices.get("child"), "self");
  assert.equal(childChoices.get(grandchildId), "descendant");
  assert.equal(childChoices.get("other"), "different-size");
  assert.equal(draftModel.parentChoices(withGrandchild.morphology, grandchildId).get("root"), "same-chain");

  const first = applied(draftModel.detachTable(saved, "child", new Map(), options));
  const childShape = findTable(first.morphology, "child");
  assert.equal(childShape.inheritsFrom, null);
  assert.equal(childShape.cells.length, 4, "the detached table copies what it inherited");
  const mappings = draftModel.coordinateMappingsForSave(first.morphology, saved, first.lineage);
  assert.deepEqual(Object.keys(mappings[0].rowIdMap), ["r1", "r2", "r3"]);

  // A new parent can detach in the same draft because mappings follow its saved children.
  const newParent = draftModel.createChildTable(saved, "root", options);
  const moved = applied(draftModel.changeParent(newParent.morphology, "child", newParent.tableId, new Map())).morphology;
  const detachedNewParent = applied(draftModel.detachTable(moved, newParent.tableId, new Map(), options));
  const childMapping = draftModel.coordinateMappingsForSave(detachedNewParent.morphology, saved, detachedNewParent.lineage);
  assert.deepEqual(childMapping.map(({ tableId }) => tableId), ["child"]);
  assert.equal(childMapping[0].rowIdMap.r1, draftModel.rootTable(detachedNewParent.morphology, "child").rows[0].id);

  const fillUndo: draftModel.FillAxisUndo = { type: "fillAxis", axis: "rows", tableId: "root", itemId: "r1", targetItemId: "r3", changes: [] };
  assert.ok(draftModel.undoSurvivesCoordinateChange({ ...fillUndo, tableId: "other" }, first.family));
  assert.ok(!draftModel.undoSurvivesCoordinateChange({ ...fillUndo, tableId: "child" }, first.family));
}

function checkCrossChainReferenceCycle() {
  const saved = baseMorphology();
  const other = findTable(saved, "other");
  other.rows = ["a", "b", "c"].map((id) => ({ id, label: "" }));
  other.columns = ["left", "right"].map((id) => ({ id, label: "" }));
  other.cells = [{ rowId: "a", columnId: "left", kind: "refer" as const, targetRowId: "b", targetColumnId: "left" }];
  const child = findTable(saved, "child");
  child.cells.push({ rowId: "r2", columnId: "c1", kind: "refer" as const, targetRowId: "r1", targetColumnId: "c1" });
  const choices = draftModel.parentChoices(saved, child.id);
  assert.equal(choices.get(other.id), "cross-chain");
  const moved = draftModel.changeParent(saved, child.id, other.id, new Map());
  assert.ok(moved.error);
  assert.equal(moved.error.kind, "cycle");
  assert.equal(moved.error.tableId, child.id);
  assert.equal(required(moved.error.shape).id, other.id, "the cycle error names coordinates in the proposed parent shape");
  assert.equal(child.inheritsFrom, "root", "a cycle leaves the branch and its coordinates in the original chain");
}

function checkParentCreationKeepsAxisUndo() {
  const saved = baseMorphology();
  const removal = applied(draftModel.removeAxisItem(saved, "root", "rows", "r3"));
  const created = draftModel.createParentTable(removal.morphology, "root", options);
  const undo = draftModel.undoAfterCreateParent(removal.undo, "root", created.tableId);
  const restored = applied(draftModel.applyUndo(created.morphology, undo)).morphology;
  assert.deepEqual(draftModel.rootTable(restored, "child").rows, draftModel.rootTable(saved, "child").rows);
  assert.deepEqual(cellsOf(restored, created.tableId), [], "undo restores the axis to the new parent and leaves its cells empty");
  assert.deepEqual(own(restored, "root", "r2", "c1"), own(saved, "root", "r2", "c1"));
  assert.deepEqual(own(restored, "root", "r3", "c1"), own(saved, "root", "r3", "c1"));
  assert.deepEqual(own(restored, "child", "r3", "c2"), own(saved, "child", "r3", "c2"));
}

function checkRulesAndPayload() {
  const saved = baseMorphology();
  // Imported tags may contain separators; untouched inputs keep them whole.
  const withSeparatorTag = draftModel.updateTable(saved, "other", {
    matchRules: [{ all: ["a, b"], none: ["c"] }, { all: [], none: [] }],
  }).morphology;
  const retitled = draftModel.updateTable(withSeparatorTag, "other", { title: "Renamed" }).morphology;
  const payload = draftModel.morphologyForSave(retitled);
  assert.deepEqual(findTable(payload, "other").matchRules, [{ all: ["a, b"], none: ["c"] }],
    "blank rows are dropped and untouched tag arrays are kept");
  const editedNone = draftModel.updateTable(retitled, "other", {
    matchRules: [{ all: ["a, b"], none: ["c"], noneText: "c，d" }],
  }).morphology;
  assert.deepEqual(findTable(draftModel.morphologyForSave(editedNone), "other").matchRules, [{ all: ["a, b"], none: ["c", "d"] }]);
  assert.ok(!("rows" in findTable(payload, "child")), "children carry no shape");
  assert.ok(!draftModel.draftIsDirty(saved, saved));
  assert.ok(draftModel.draftIsDirty(retitled, saved));

  const conflicting = draftModel.updateTable(saved, "other", { matchRules: [{ all: ["n"], none: [], noneText: "n" }, { all: [], none: [], noneText: "x" }] }).morphology;
  assert.deepEqual(draftModel.ruleRowErrors(conflicting).map(({ index, reason }) => [index, reason]),
    [[0, "conflicting_tags"], [1, "empty_all"]]);

  const coverage = draftModel.slotCoverage(saved.slots[0]);
  assert.deepEqual(coverage.get("child"), [
    { tableId: "root", rowIndexes: [0], full: true },
    { tableId: "other", rowIndexes: [0], full: false },
  ], "a table covering one of two rule rows is a partial cover");
  assert.deepEqual(coverage.get("root"), []);

  const removal = applied(draftModel.removeAxisItem(saved, "root", "rows", "r3"));
  assert.equal(draftModel.clearedTemplateReferenceCount(saved, removal.morphology), 1);
  assert.ok(createMorphologyResolver(draftModel.normalizedDraft(removal.morphology)));
}

function checkSlotArrangement() {
  const saved = baseMorphology();
  const joined = draftModel.moveTableToSlot(saved, "lonely", "s1").morphology;
  assert.equal(joined.slots.length, 1);
  assert.equal(required(joined.slots[0].tables.at(-1)).id, "lonely");
  const extracted = draftModel.extractTableToOwnSlot(joined, "child", options).morphology;
  assert.deepEqual(extracted.slots.map(({ tables }) => tables.map(({ id }) => id)), [["root", "other", "lonely"], ["child"]]);
  const created = draftModel.createTable(extracted, { afterSlotId: extracted.slots[0].id, ...options });
  assert.equal(created.morphology.slots[1].tables[0].id, created.tableId, "a new table follows the selected slot");
  assert.equal(draftModel.moveSlot(created.morphology, created.morphology.slots[2].id, 0).morphology.slots[0].tables[0].id, "child");

  const appended = draftModel.createTable(saved, { slotId: "s2", ...options });
  assert.deepEqual(appended.morphology.slots.map(({ id, tables }) => [id, tables.map((table) => table.id)]), [
    ["s1", ["root", "child", "other"]],
    ["s2", ["lonely", appended.tableId]],
  ], "creating in a slot appends to it and leaves the other slots in place");
}

checkAxisRemovalUndo();
checkUndoCycleConflict();
checkAxisRemovalCycles();
checkTableDeletionUndo();
checkFillAndCells();
checkInheritanceAndDetachment();
checkCrossChainReferenceCycle();
checkParentCreationKeepsAxisUndo();
checkRulesAndPayload();
checkSlotArrangement();
console.log("Morphology draft model checks passed.");
