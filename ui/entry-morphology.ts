import { isCompositionKey } from "../app/core/dom.ts";
import { shallowReactive } from "vue";
import { aText, t } from "../app/core/i18n.ts";
import { appConfirm } from "../app/core/dialogs.ts";
import { showContextMenu } from "../app/core/context-menu.ts";
import type { DictionaryInstance } from "../app/workspace/entry-writes.ts";
import * as model from "../lib/morphology-model.mts";
import { axisLabel, choices, contextLabeler, displayMorphology, resolverFor, title, type DefinitionContext } from "./morphology.ts";
import { field, submittedText, type TextField } from "./native.ts";

type Opening = model.EntryMorphologyInput & { id: string };
type Preview = model.MorphologyMatchSource & { lemma: string; definitions: DefinitionContext[] };
type Layer = model.EntryMorphologyTable;
type Cell = model.MorphologyOverride;
const hasContent = (table: Layer) => Boolean(table.notes.trim() || table.overrides.length);

interface Card {
  id: string; title: string; untitled: boolean; context: string; expanded: boolean; content: boolean;
  notes: TextField;
  columns: { id: string; label: string }[];
  rows: { id: string; label: string; cells: EditCell[] }[];
}
interface EditCell extends model.CellCoordinate {
  field: TextField; label: string; placeholder: string; note: string;
  overridden: boolean; absent: boolean;
}
interface Dormant {
  id: string; title: string; untitled: boolean; notes: string;
  overrides: { id: string; label: string; value: string }[];
}

function createForm(
  kind: "full" | "partial", initial: Opening, preview: () => Preview,
  morphology: model.Morphology, expanded: Map<string, boolean>,
) {
  const view = shallowReactive({
    key: Symbol("entry morphology"), kind, templates: Boolean(morphology.slots.length),
    cards: [] as Card[], dormant: [] as Dormant[], showDormant: false,
    choices: [] as ReturnType<typeof choices>, mode: "auto" as model.MorphologyMode,
  });
  const state = model.normalizeEntryMorphologyState(initial);
  const initialNotes = new Map(state.morphologyTables.map(table => [table.tableId, table.notes]));
  const resolver = resolverFor(morphology);
  const templates = new Map(morphology.slots.flatMap(slot => slot.tables).map(table => [table.id, table]));
  const buffers = new Map<string, { notes: TextField; cells: Map<string, TextField> }>();
  let closed = false;

  function collect() {
    return model.normalizeEntryMorphologyState({
      morphologyMode: state.morphologyMode,
      morphologyTables: state.morphologyTables.filter(layer => templates.has(layer.tableId))
        .map(layer => ({ ...layer, notes: submittedText(initialNotes.get(layer.tableId) ?? "", layer.notes) })),
    });
  }
  function layer(id: string) {
    let own = state.morphologyTables.find(table => table.tableId === id);
    if (!own) {
      own = { tableId: id, notes: "", overrides: [] };
      state.morphologyTables.push(own);
    }
    return own;
  }
  function buffer(own: Layer) {
    let result = buffers.get(own.tableId);
    if (!result) {
      result = { notes: field(own.notes), cells: new Map() };
      buffers.set(own.tableId, result);
    }
    return result;
  }

  function project(table: model.MorphologyTable, context: string, lemma: string): Card {
    const { id } = table;
    const shape = resolver.tableShape(id);
    const own = layer(id);
    const fields = buffer(own);
    if (hasContent(own) && !expanded.has(id)) expanded.set(id, true);
    // Construct two resolvers per table, shared by every coordinate. Never
    // recalculate template matching or read the whole form inside a cell loop.
    const current = resolver.cellResolver(id, lemma, own.overrides);
    const template = resolver.cellResolver(id, lemma);
    const records = resolver.templateCells(id);
    const overrides = new Map(own.overrides.map(cell => [model.morphologyCellKey(cell.rowId, cell.columnId), cell]));
    function cell(rowId: string, columnId: string): EditCell {
      const key = model.morphologyCellKey(rowId, columnId);
      const override = overrides.get(key);
      const source = records.get(key);
      const value = current(rowId, columnId);
      const absent = override?.kind === "absent";
      const placeholder = absent ? aText("覆写为不存在", "Overridden as absent") : override ? ""
        : value.kind === "absent" ? aText("模板中不存在", "Absent in template") : value.value;
      const notes = [];
      if (source?.kind === "refer") notes.push("= " + model.morphologyCellLabel(shape, source.targetRowId, source.targetColumnId));
      if (override) {
        const original = template(rowId, columnId);
        notes.push(original.kind === "absent" ? aText("已覆写 · 模板中不存在", "Overridden · absent in template")
          : aText("已覆写 · 模板 ", "Overridden · template ") + (original.value || aText("（空白）", "(blank)")));
      }
      const input = fields.cells.get(key) ?? field(override?.kind === "form" ? override.value : "");
      fields.cells.set(key, input);
      return {
        rowId, columnId, field: input, label: model.morphologyCellLabel(shape, rowId, columnId),
        placeholder, note: notes.join(" · "), overridden: Boolean(override), absent,
      };
    }
    return {
      id, title: title(table), untitled: !table.title, context, expanded: expanded.get(id) ?? false,
      content: hasContent(own), notes: fields.notes,
      columns: shape.columns.map((col, i) => ({ id: col.id, label: axisLabel(col, i) })),
      rows: shape.rows.map((row, i) => ({
        id: row.id, label: axisLabel(row, i), cells: shape.columns.map(col => cell(row.id, col.id)),
      })),
    };
  }
  function dormant(table: model.MorphologyTable, own: Layer): Dormant {
    const shape = resolver.tableShape(table.id);
    return {
      id: table.id, title: title(table), untitled: !table.title, notes: own.notes,
      overrides: own.overrides.map(item => ({
        id: model.morphologyCellKey(item.rowId, item.columnId),
        label: model.morphologyCellLabel(shape, item.rowId, item.columnId),
        value: item.kind === "form" ? item.value : aText("不存在", "absent"),
      })),
    };
  }

  function refresh() {
    if (closed) return;
    const data = preview();
    view.mode = state.morphologyMode;
    const auto = view.mode === "auto";
    const assignment = auto ? resolver.resolveAutomaticTables(model.morphologyMatchContexts(data)) : null;
    const ids = assignment?.tableIds ?? state.morphologyTables.map(table => table.tableId);
    const visible = new Set(ids);
    const label = contextLabeler(data.definitions);
    view.cards = ids.flatMap(id => {
      const table = templates.get(id);
      if (!table) return [];
      const contexts = assignment?.contexts ?? [];
      const matching = contexts.filter(item => item.tableIds.includes(id)).map(item => item.definitionId);
      return [project(table, matching.length < contexts.length ? label(matching) : "", data.lemma)];
    });
    view.dormant = !auto ? [] : state.morphologyTables.flatMap(own => {
      const table = templates.get(own.tableId);
      return table && !visible.has(own.tableId) && hasContent(own) ? [dormant(table, own)] : [];
    });
    view.choices = auto ? [] : choices(morphology).filter(item => !visible.has(item.id));
  }
  function updateCard(id: string) {
    const template = templates.get(id);
    if (!template || closed) return;
    const { lemma } = preview();
    view.cards = view.cards.map(card => card.id === id ? project(template, card.context, lemma) : card);
  }
  function toggle(card: Card) {
    expanded.set(card.id, !card.expanded);
    updateCard(card.id);
  }
  function notes(card: Card) {
    const own = layer(card.id);
    own.notes = card.notes.initial = card.notes.input?.value ?? "";
    if (card.content !== hasContent(own)) updateCard(card.id);
  }
  function set(id: string, cell: EditCell, next: Cell | null) {
    const own = layer(id);
    const index = own.overrides.findIndex(item => item.rowId === cell.rowId && item.columnId === cell.columnId);
    if (next && index >= 0) own.overrides[index] = next;
    else if (index >= 0) own.overrides.splice(index, 1);
    else if (next) own.overrides.push(next);
    updateCard(id);
  }
  function edit(id: string, cell: EditCell) {
    cell.field.initial = cell.field.input?.value ?? "";
    const value = cell.field.initial.trim();
    set(id, cell, value ? { rowId: cell.rowId, columnId: cell.columnId, kind: "form", value } : null);
  }
  function menu(id: string, cell: EditCell, event: MouseEvent | KeyboardEvent) {
    if (event instanceof KeyboardEvent && (isCompositionKey(event) || !(event.key === "ContextMenu" || event.shiftKey && event.key === "F10"))) return;
    const input = cell.field.input;
    if (!input) return;
    event.preventDefault();
    const rect = input.closest("td")?.getBoundingClientRect() ?? input.getBoundingClientRect();
    const position = event instanceof MouseEvent && (event.clientX || event.clientY)
      ? event : { clientX: rect.left, clientY: rect.bottom + 4 };
    function choose(absent: boolean) {
      if (!input?.isConnected || closed || input.closest("[inert]")) return;
      cell.field.initial = input.value = "";
      set(id, cell, absent ? { kind: "absent", rowId: cell.rowId, columnId: cell.columnId } : null);
      input.focus();
    }
    showContextMenu(position, aText("格操作", "Cell actions"), [
      {
        key: "absent", label: aText("标为不存在", "Mark as absent"),
        disabledReason: cell.absent ? aText("这一格已标为不存在", "This cell is already absent") : "",
        handler: () => choose(true),
      },
      {
        key: "restore", label: aText("恢复模板结果", "Restore template result"),
        disabledReason: cell.overridden ? "" : aText("这一格没有覆写", "This cell has no override"),
        handler: () => choose(false),
      },
    ], { returnFocus: input });
  }
  function toggleMode() {
    if (state.morphologyMode === "auto") {
      state.morphologyTables = model.materializeAutomaticMorphologyTables({ ...preview(), ...collect() }, morphology);
      state.morphologyMode = "manual";
    } else {
      state.morphologyMode = "auto";
      state.morphologyTables = state.morphologyTables.filter(hasContent);
    }
    refresh();
  }
  function add(id: string) {
    if (templates.has(id)) layer(id);
    refresh();
  }
  function move(id: string, delta: number) {
    const tables = state.morphologyTables;
    const index = tables.findIndex(item => item.tableId === id);
    if (index < 0 || !tables[index + delta]) return;
    tables.splice(index + delta, 0, tables.splice(index, 1)[0]);
    refresh();
  }
  async function remove(card?: Card) {
    let message = "";
    if (card?.content) {
      const count = layer(card.id).overrides.length;
      message = aText(
        `删除“${card.title}”及这个词在其上的 ${count} 格覆写和备注？`,
        `Delete “${card.title}” with this entry's ${count} overridden cells and notes on it?`,
      );
    } else if (!card) {
      const cells = view.dormant.reduce((sum, item) => sum + item.overrides.length, 0);
      const notes = view.dormant.filter(item => item.notes.trim()).length;
      const names = view.dormant.map(item => `“${item.title}”`).join(aText("、", ", "));
      message = aText(
        `删除${names}上的 ${cells} 格覆写和 ${notes} 条备注？这个词以后重新匹配到这些表时也不会恢复。`,
        `Delete ${cells} overridden cells and ${notes} notes on ${names}? They will not come back if this entry matches these tables again.`,
      );
    }
    const ids = new Set(card ? [card.id] : view.dormant.map(item => item.id));
    if (message && !(await appConfirm(message, { danger: true, confirmText: t("delete") }))) return false;
    if (closed) return false;
    state.morphologyTables = state.morphologyTables.filter(item => !ids.has(item.tableId));
    for (const id of ids) buffers.delete(id);
    refresh();
    return true;
  }
  refresh();
  return { view, refresh, collect, toggle, toggleMode, notes, edit, menu, move, remove, add, close() { closed = true; } };
}

export type MorphologyForm = ReturnType<typeof createForm>;
export function createEntryMorphology() {
  const expansion = new WeakMap<DictionaryInstance, Map<string, Map<string, boolean>>>();
  const current = shallowReactive({ form: null as MorphologyForm | null });
  function close() {
    current.form?.close();
    current.form = null;
  }
  function open(
    kind: "full" | "partial", entry: Opening, preview: () => Preview,
    morphology: model.Morphology, instance: DictionaryInstance,
  ) {
    close();
    const known = expansion.get(instance) ?? new Map<string, Map<string, boolean>>();
    expansion.set(instance, known);
    const expanded = known.get(entry.id) ?? new Map<string, boolean>();
    if (entry.id) known.set(entry.id, expanded);
    current.form = createForm(kind, entry, preview, morphology, expanded);
  }
  return { current, display: displayMorphology, open, close };
}
