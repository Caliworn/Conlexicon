import { aText } from "../app/core/i18n.ts";
import type { EntryDetail } from "../lib/api-contract.mts";
import * as model from "../lib/morphology-model.mts";

const resolvers = new WeakMap<model.Morphology, model.MorphologyResolver>();
export function resolverFor(morphology: model.Morphology) {
  let resolver = resolvers.get(morphology);
  if (!resolver) {
    resolver = model.createMorphologyResolver(morphology);
    resolvers.set(morphology, resolver);
  }
  return resolver;
}

export const title = (table: { title: string }) => table.title || aText("未命名表格", "Untitled table");
export const axisLabel = (axis: model.MorphologyAxisItem, index: number) => axis.label || String(index + 1);

export function choices(morphology: model.Morphology) {
  const count = new Map<string, number>();
  for (const slot of morphology.slots) for (const table of slot.tables) count.set(title(table), (count.get(title(table)) ?? 0) + 1);
  return morphology.slots.flatMap((slot, slotIndex) => slot.tables.map((table, i) => {
    const name = title(table);
    const where = slot.tables.length > 1
      ? aText(`槽位 ${slotIndex + 1} 第 ${i + 1} 张`, `slot ${slotIndex + 1}, table ${i + 1}`)
      : aText(`槽位 ${slotIndex + 1}`, `slot ${slotIndex + 1}`);
    return { id: table.id, label: (count.get(name) ?? 0) > 1 ? `${name}（${where}）` : name };
  }));
}

export interface DefinitionContext {
  id: string;
  tags?: readonly string[];
  meaning?: string;
  note?: string;
  examples?: readonly unknown[];
}
export function contextLabeler(definitions: readonly DefinitionContext[] = []) {
  const visible = new Map<string | null, number>();
  for (const item of definitions) {
    if (item.meaning || item.examples?.length || item.note || item.tags?.length) visible.set(item.id, visible.size + 1);
  }
  return (ids: (string | null)[]) => {
    const numbers = ids.map(id => visible.get(id)).filter(Boolean);
    const parts = [];
    if (numbers.length) parts.push(aText("释义 ", "Definition ") + numbers.join(aText("、", ", ")));
    if (ids.some(id => !visible.has(id))) parts.push(aText("词条标签", "Entry tags"));
    return parts.join(aText("；", "; "));
  };
}

// A single evaluation feeds visual spans, the unmerged accessible table, and
// override markers. In nonrectangular regions only the chosen rectangle holds
// text. The other cells keep outer edges while opening shared inner borders.
export function readGrid(
  shape: model.MorphologyShape, resolve: ReturnType<model.MorphologyResolver["cellResolver"]>, caption: string,
) {
  const values = shape.rows.map(row => shape.columns.map(column => resolve(row.id, column.id)));
  const regions = model.morphologyMergeRegions(values);
  const regionOf = new Map<string, number>();
  const spans = new Map<string, model.MergeRectangle>();
  const covered = new Set<string>();
  const key = (r: number, c: number) => r + "," + c;
  regions.forEach((region, i) => {
    for (const cell of region.cells) regionOf.set(key(cell.row, cell.column), i);
    const { row, column, rowSpan, colSpan } = region.rectangle;
    spans.set(key(row, column), region.rectangle);
    for (let r = row; r < row + rowSpan; r++) {
      for (let c = column; c < column + colSpan; c++) {
        if (row !== r || column !== c) covered.add(key(r, c));
      }
    }
  });
  const rows = shape.rows.map((axis, r) => ({
    id: axis.id, label: axisLabel(axis, r),
    cells: values[r].map((cell, c) => {
      const id = key(r, c);
      const region = regionOf.get(id);
      const span = spans.get(id);
      const classes = { "is-absent": cell.kind === "absent", "is-overridden": cell.overridden };
      const adjacent = (r: number, c: number) => region !== undefined && !span && regionOf.get(key(r, c)) === region;
      return {
        ...cell, id: shape.columns[c].id, classes, covered: covered.has(id),
        mergedClasses: {
          ...classes, "is-merged": region !== undefined,
          "open-top": adjacent(r - 1, c), "open-bottom": adjacent(r + 1, c),
          "open-left": adjacent(r, c - 1), "open-right": adjacent(r, c + 1),
        },
        rowSpan: span && span.rowSpan > 1 ? span.rowSpan : undefined,
        colSpan: span && span.colSpan > 1 ? span.colSpan : undefined,
        visual: region !== undefined && !span ? "" : cell.kind === "absent" ? "—" : cell.value,
      };
    }),
  }));
  return {
    caption, merged: regions.length > 0, rows,
    columns: shape.columns.map((item, i) => ({ id: item.id, label: axisLabel(item, i) })),
  };
}
export type ReadGrid = ReturnType<typeof readGrid>;

export function displayMorphology(entry: EntryDetail, morphology: model.Morphology) {
  const resolver = resolverFor(morphology);
  const byId = new Map(morphology.slots.flatMap(slot => slot.tables).map(table => [table.id, table]));
  function tables(ids: string[]) {
    return ids.flatMap(id => {
      const table = byId.get(id);
      if (!table) return [];
      const own = entry.morphologyTables.find(item => item.tableId === id);
      const resolve = resolver.cellResolver(id, entry.lemma, own?.overrides);
      return [{ id, title: table.title, notes: own?.notes?.trim(), grid: readGrid(resolver.tableShape(id), resolve, title(table)) }];
    });
  }
  if (entry.morphologyMode === "manual") {
    const selected = tables(entry.morphologyTables.map(table => table.tableId));
    return selected.length ? { manual: selected, groups: [] } : null;
  }
  const assignment = resolver.resolveAutomaticTables(model.morphologyMatchContexts(entry));
  const groups = model.morphologyDisplayGroups(assignment);
  if (!groups.length) return null;
  const label = contextLabeler(entry.definitions);
  return {
    manual: null,
    groups: groups.map(group => ({
      id: group.tableIds[0], shared: group.shared,
      label: group.shared ? groups.length > 1 ? aText("共用", "Shared") : "" : label(group.definitionIds),
      tables: tables(group.tableIds),
    })),
  };
}
export type MorphologyDisplay = ReturnType<typeof displayMorphology>;
export type DisplayTable = NonNullable<NonNullable<MorphologyDisplay>["manual"]>[number];
