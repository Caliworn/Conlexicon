// One display list, two independent height histories. Window placeholders
// carry either a count of results or an estimated weight of root groups.
// Build only loaded windows (plus one placeholder for each distant one).
import type { RootGroup } from "../../lib/api-contract.mts";
import { createQueryWindowHeights, type QueryWindowHeights } from "../../lib/query-window-heights.mts";
import * as roots from "../../lib/root-group-layout.mts";
import type { EntryConditions } from "../workspace/entry-conditions.ts";
import type { EntryFilters } from "../workspace/entry-filters.ts";
import type { EntryQuery } from "../workspace/entry-query.ts";
import type { ListEntry } from "../workspace/entry-query-api.ts";
import type { RootGroupQuery } from "../workspace/root-group-query.ts";
import type { QueryWindow } from "../workspace/query-windows.ts";
import { currentLanguage } from "../core/i18n.ts";
import type { EntryLabels } from "./entry-labels.ts";
import type { VirtualController } from "./virtual-list.ts";

type PlainQuery = NonNullable<ReturnType<EntryQuery["current"]>>;
type RootQuery = NonNullable<ReturnType<RootGroupQuery["current"]>>;
type Page = { windowPageIndex: number };
type Place = Page & { windowEstimateScale: number };
type RootPlace = Place & { groupIndex: number };
type PlainRow = Place & { kind: "entry"; entry: ListEntry; resultIndex: number };
type GroupRow = RootPlace & { weight: number } & (
  | { kind: "root"; group: RootGroup; expanded: boolean }
  | { kind: "derived"; entry: ListEntry; rootId: string; first: boolean; last: boolean }
  | { kind: "derived-placeholder"; estimatedHeight: number; status: string; rootId: string }
);
type WindowPlaceholder = Page & { kind: "window-placeholder"; status: string; estimatedHeight: number } & (
  | { resultIndex: number; resultCount: number }
  | { groupStart: number; groupCount: number; weight: number }
);
export type EntryRow = PlainRow | GroupRow | WindowPlaceholder;
interface Context {
  list: Pick<VirtualController<EntryRow, unknown>, "estimatedItemHeight" | "items" | "sizes" | "heightFor" | "sizeKey">;
  labels: ReturnType<typeof EntryLabels.create>;
  conditions: EntryConditions;
  filters: EntryFilters;
  pageSize: number;
  expanded(group: RootGroup): boolean;
  expansion(): roots.RootExpansionState;
  toggles(): Map<number, roots.ToggledRootGroup[]>;
}

// Navigator coordinates are result indexes for normal entries, weights
// for roots. A loaded derived row must have the same ordering as its group.
function layoutRows(items: readonly { value: EntryRow }[]) {
  let total = 0;
  const rows = items.map(({ value }) => {
    const start = "resultIndex" in value ? value.resultIndex : total;
    const count = "weight" in value ? value.weight : value.kind === "entry" ? 1 : value.resultCount;
    total = start + count;
    return { start, count };
  });
  return { items, rows, total };
}

function rootIndex(row: EntryRow, fraction: number) {
  if ("groupIndex" in row) return row.groupIndex;
  if ("groupStart" in row) return row.groupStart + Math.min(row.groupCount - 1, Math.floor(fraction * row.groupCount));
  // A mode switch may be retaining the previous list while reading.
  return 0;
}

function openGroups(rows: EntryRow[]) {
  const open = new Set<string>();
  for (const row of rows) {
    if (row.kind === "root" && row.expanded) open.add(row.group.root.id);
    if (row.kind === "derived-placeholder") open.add(row.rootId);
  }
  return [...open];
}

function getKey(row: EntryRow) {
  switch (row.kind) {
    case "window-placeholder": return `window-placeholder:${"weight" in row ? "root-groups" : "entries"}:${row.windowPageIndex}`;
    case "entry": return `entry:${row.entry.id}`;
    case "root": return `root:${row.group.root.id}`;
    case "derived": return `derived:${row.rootId}:${row.entry.id}`;
    case "derived-placeholder": return `derived-status:${row.rootId}:${row.status}`;
  }
}

function create({ list, pageSize, labels, conditions, filters, expansion, expanded, toggles }: Context) {
  const ordinary = createQueryWindowHeights();
  const grouped = createQueryWindowHeights();
  let shown: QueryWindowHeights | null = null;

  // A row may be read repeatedly while another window is being measured.
  // Cache its size inputs only for the lifetime of the read-only summary.
  const content = new WeakMap<ListEntry, string>();
  function contentKey(entry: ListEntry) {
    let value = content.get(entry);
    if (!value) {
      value = JSON.stringify([
        entry.id, entry.updatedAt, entry.lemma, entry.pronunciation, entry.tags, entry.effectiveTags,
        entry.definitionPreviews.map(item => [item.id, item.meaning, item.parts]),
        entry.searchHits?.map(hit => [hit.field, hit.sourceType, hit.sourcePosition, hit.value.slice(0, 73)]),
        entry.qualityIssues?.map(issue => [issue.code, issue.severity]),
      ]);
      content.set(entry, value);
    }
    return value;
  }

  // The actual per-draw settings are shared by all cards. The registry
  // token is small even for a dictionary with thousands of distinct tags.
  function appearance() {
    const settings = labels.dictionarySettings();
    return [
      currentLanguage, list.estimatedItemHeight, settings.entryListTagDisplayLimit, settings.entryListTagsIncludeParts,
      settings.entryListRawTagDisplay, settings.entryListRawPartDisplay, settings.entryListTagFiltering,
      settings.searchHighlight, conditions.fieldsKey(), labels.tagRegistrySignature(),
    ];
  }

  function sync<T>(heights: QueryWindowHeights, queryId: number, windows: QueryWindow<T>[], estimate: (page: QueryWindow<T>) => number) {
    heights.sync(queryId, windows, {
      estimate,
      shownHeight(index) {
        if (shown !== heights) return 0;
        return list.items.reduce((total, item) => item.value.windowPageIndex === index
          ? total + (list.sizes.get(item.key) || item.estimatedHeight) : total, 0);
      },
    });
    shown = heights;
  }

  function ordinaryRows({ id, total, windows }: PlainQuery): EntryRow[] {
    const count = (page: QueryWindow<ListEntry>) => Math.max(0, Math.min(pageSize, total - page.offset));
    const estimate = (page: QueryWindow<ListEntry>) => count(page) * list.estimatedItemHeight;
    sync(ordinary, id, windows, estimate);
    return windows.flatMap<EntryRow>(page => page.status === "success"
      ? page.items.map((entry, position): PlainRow => ({
        kind: "entry", entry, windowPageIndex: page.index,
        windowEstimateScale: ordinary.scale(page.index), resultIndex: page.offset + position,
      }))
      : [{
        kind: "window-placeholder", windowPageIndex: page.index, status: page.status,
        estimatedHeight: ordinary.measured(page.index) || estimate(page),
        resultIndex: page.offset, resultCount: count(page),
      }]);
  }

  function rootRows({ id, windows, metrics, entries }: RootQuery): EntryRow[] {
    const toggled = toggles();
    const mode = expansion();
    const height = list.estimatedItemHeight;
    const estimate = (page: QueryWindow<RootGroup>) => roots.windowHeight(height, metrics[page.index], mode, toggled.get(page.index));
    sync(grouped, id, windows, estimate);

    function rowsOf(group: RootGroup, place: RootPlace): GroupRow[] {
      const rootId = group.root.id;
      const isOpen = expanded(group);
      const card: GroupRow = {
        kind: "root", group, expanded: isOpen, ...place, weight: roots.rootCardHeight(height, isOpen),
      };
      if (!isOpen) return [card];
      const derived = entries.get(rootId);
      if (derived?.status === "success") {
        const last = derived.items.length - 1;
        return [card, ...derived.items.map((entry, index): GroupRow => ({
          kind: "derived", entry, rootId, ...place,
          first: index === 0, last: index === last, weight: roots.derivedRowHeight(index === last),
        }))];
      }
      const weight = roots.derivedPanelHeight(group.derivedCount);
      return [card, {
        kind: "derived-placeholder", rootId, ...place, weight, status: derived?.status ?? "idle",
        estimatedHeight: weight * place.windowEstimateScale,
      }];
    }
    return windows.flatMap<EntryRow>(page => {
      if (page.status === "success") {
        return page.items.flatMap((group, position) => rowsOf(group, {
          groupIndex: page.offset + position, windowPageIndex: page.index, windowEstimateScale: grouped.scale(page.index),
        }));
      }
      const weight = estimate(page);
      return [{
        kind: "window-placeholder", windowPageIndex: page.index, weight, status: page.status,
        groupStart: page.offset, groupCount: metrics[page.index].groupCount,
        estimatedHeight: grouped.measured(page.index) || weight,
      }];
    });
  }

  function build(query: PlainQuery | RootQuery) {
    const root = "metrics" in query;
    const heights = root ? grouped : ordinary;
    const rows = root ? rootRows(query) : ordinaryRows(query);
    const filter = filters.current();
    const identity = filter && [filter.titleDescriptor, "filter" in filter ? filter.filter : filter.resultSource, filters.index()];
    const resetToken = JSON.stringify([query.dictionaryId, root, conditions.normalizedText(), query.sort, identity]);
    const settings = JSON.stringify([query.dictionaryId, root, conditions.normalizedText(), identity, appearance()]);
    const height = list.estimatedItemHeight;
    const natural = (row: PlainRow | GroupRow) => row.kind === "entry" ? height : row.weight;
    function getSizeCacheKey(row: EntryRow) {
      if (row.kind === "window-placeholder" || row.kind === "derived-placeholder") {
        return getKey(row) + ":" + currentLanguage + ":" + Math.round(row.estimatedHeight);
      }
      const role = row.kind === "entry" ? "entry"
        : row.kind === "root" ? "root:" + row.expanded + ":" + row.group.derivedCount
          : "derived:" + row.rootId + ":" + row.last;
      return role + "|" + settings + "|" + contentKey(row.kind === "root" ? row.group.root : row.entry);
    }
    // A reloaded window takes over its placeholder's total. Already
    // measured rows retain their heights; scale only the remaining space.
    for (const index of heights.unsettled()) {
      const subset = rows.filter((row): row is PlainRow | GroupRow =>
        row.kind !== "window-placeholder" && row.windowPageIndex === index);
      let cached = 0, uncached = 0;
      for (const row of subset) {
        const measured = row.kind === "derived-placeholder" ? 0 : list.heightFor(list.sizeKey(getSizeCacheKey(row)));
        if (measured) cached += measured;
        else uncached += natural(row);
      }
      const scale = heights.settle(index, { cached, uncached });
      for (const row of subset) {
        row.windowEstimateScale = scale;
        if (row.kind === "derived-placeholder") row.estimatedHeight = row.weight * scale;
      }
    }
    function getEstimatedHeight(row: EntryRow) {
      return row.kind === "window-placeholder" || row.kind === "derived-placeholder"
        ? row.estimatedHeight : natural(row) * row.windowEstimateScale;
    }
    return { rows, options: { resetToken, getKey, getEstimatedHeight, getSizeCacheKey } };
  }
  return {
    build,
    reset() { grouped.reset(); ordinary.reset(); shown = null; },
    resetRoots: grouped.reset,
  };
}

export const EntryRowLayout = { create, layoutRows, rootIndex, openGroups };
