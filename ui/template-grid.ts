
import { aText } from "../app/core/i18n.ts";
import * as draft from "../lib/morphology-draft-model.mts";
import * as model from "../lib/morphology-model.mts";
import { axisLabel, readGrid, title } from "./morphology.ts";
import { nameOf, type TemplateProblems } from "./template-trial.ts";

export type PickTarget = { kind: "cell"; cursor: model.CellCoordinate } & model.CellCoordinate
  | { kind: draft.MorphologyAxis; itemId: string; cursor: { itemId: string } };

function banner(pick: PickTarget | null, shape: draft.DraftShape) {
  if (!pick) return "";
  const prompt = pick.kind === "cell"
    ? aText("选择要引用的格", "Choose the cell to refer to")
    : pick.kind === "rows" ? aText("选择要引用的行", "Choose the row to refer to") : aText("选择要引用的列", "Choose the column to refer to");
  let target = "";
  if (pick.kind === "cell") target = model.morphologyCellLabel(shape, pick.cursor.rowId, pick.cursor.columnId);
  else {
    const index = shape[pick.kind].findIndex(item => item.id === pick.cursor.itemId);
    if (index >= 0) target = axisLabel(shape[pick.kind][index], index);
  }
  return prompt + (target ? " · " + target : "") + " — " + aText("点选，或用方向键移动后按 Enter；Esc 取消", "click, or move with the arrow keys and press Enter; Esc cancels");
}

function wordForm(module: draft.MorphologyDraft, table: draft.DraftTable, shape: draft.DraftShape,
  problems: TemplateProblems, lemma: string) {
  if (!lemma) return {};
  const problem = [...problems.cycles, ...problems.cellErrors].find(({ tableId }) =>
    draft.descendantTableIds(module, tableId).includes(table.id));
  if (problem) {
    const cell = model.morphologyCellLabel(shape, problem.rowId, problem.columnId);
    const name = nameOf(module, problem.tableId);
    return { error: aText(`“${name}”的 ${cell} 有错误，试算已暂停。`, `Cell ${cell} of “${name}” has an error; the trial is paused.`) };
  }
  const resolver = model.createMorphologyResolver(draft.normalizedDraft(module));
  return { grid: readGrid(resolver.tableShape(table.id), resolver.cellResolver(table.id, lemma), title(table) + " · " + lemma) };
}

export function chips(table: draft.DraftTable) {
  return draft.collectRuleRows(table).filter(row => !row.empty).map(row => ({
    ...row, label: row.all.join(", ") + (row.none.length ? " · " + aText("排除", "except") + "：" + row.none.join(", ") : ""),
  }));
}

export function gridFor(module: draft.MorphologyDraft, id: string, problems: TemplateProblems, pick: PickTarget | null, lemma: string) {
  const location = draft.locateTable(module, id);
  if (!location) return null;
  const { table, slot, slotIndex } = location;
  const shape = draft.rootTable(module, id);
  const slotName = slot.tables.length > 1
    ? slot.name || aText("未命名槽位", "Untitled slot")
    : aText(`独立槽位 ${slotIndex + 1}`, `own slot ${slotIndex + 1}`);
  const key = (point: model.CellCoordinate) => JSON.stringify([point.rowId, point.columnId]);
  const errors = new Map<string, string>();
  for (const cycle of problems.cycles) if (cycle.tableId === id) errors.set(key(cycle), aText("引用形成了循环", "References form a loop"));
  for (const error of problems.cellErrors) if (error.tableId === id) errors.set(key(error), error.message);
  // One walk up the chain for the whole grid. A nearer record masks a more distant one.
  const effective = new Map<string, model.MorphologyTemplateCell>();
  for (let source: draft.DraftTable | null = table; source; source = source.inheritsFrom ? draft.findTable(module, source.inheritsFrom) : null) {
    for (const record of source.cells) if (!effective.has(key(record))) effective.set(key(record), record);
  }
  const own = new Set(table.cells);
  const describe = (record: model.MorphologyTemplateCell) => {
    if (record.kind === "absent") return aText("不存在", "Absent");
    if (record.kind === "refer") return "= " + model.morphologyCellLabel(shape, record.targetRowId, record.targetColumnId);
    return record.sourceText;
  };
  const rows = shape.rows.map(row => ({
    item: row,
    cells: shape.columns.map(column => {
      const rowId = row.id, columnId = column.id;
      const point = key({ rowId, columnId });
      const value = effective.get(point);
      const record = value && own.has(value) ? value : null;
      const state = record?.kind ?? (table.inheritsFrom ? "inherited" : "unfilled");
      const placeholder = record ? "" : table.inheritsFrom
        ? aText("继承", "Inherited") + " · " + (value ? describe(value) : aText("未填写", "not filled"))
        : aText("未填写", "Not filled");
      return {
        rowId, columnId, state, placeholder, label: model.morphologyCellLabel(shape, rowId, columnId),
        text: record ? describe(record) : "", error: errors.get(point),
        target: pick?.kind === "cell" ? pick.cursor.rowId === rowId && pick.cursor.columnId === columnId
          : pick?.kind === "rows" ? pick.cursor.itemId === rowId : pick?.cursor.itemId === columnId,
        source: pick?.kind === "cell" && pick.rowId === rowId && pick.columnId === columnId,
      };
    }),
  }));
  return {
    table, shape, rows, slotName, rules: chips(table), lemma,
    parent: table.inheritsFrom ? nameOf(module, table.inheritsFrom) : "",
    shapeNote: aText(`行列由“${title(shape)}”决定。`, `Rows and columns come from “${title(shape)}”.`),
    banner: banner(pick, shape), trial: wordForm(module, table, shape, problems, lemma.trim()),
  };
}
