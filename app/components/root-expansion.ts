// Manual decisions survive eviction and query rebuilds. Only a position
// measured for this particular query may contribute to its segment weights.
import { groupIsExpanded, type ToggledRootGroup } from "../../lib/root-group-layout.mts";
import type { RootGroup } from "../../lib/api-contract.mts";
import type { RootGroupQuery } from "../workspace/root-group-query.ts";
import type { QueryWindow } from "../workspace/query-windows.ts";

type PlacedGroup = ToggledRootGroup & { queryKey: string; queryId: number };
interface Options {
  query: () => Pick<RootGroupQuery, "current" | "dropEntries">;
  searching(): boolean;
  windowSize: number;
  resetMeasurements(): void;
}

function create({ query, searching, windowSize, resetMeasurements }: Options) {
  let expandAll = false;
  // A null position is a real manual override in a window not yet read.
  const overrides = new Map<string, PlacedGroup | null>();

  const state = () => ({ expandAll, search: searching() });
  const expanded = (group: RootGroup) => groupIsExpanded(group, state(), overrides.has(group.root.id));

  function stored(window: Readonly<QueryWindow<RootGroup>>, queryKey: string, queryId: number) {
    if (!overrides.size) return;
    window.items.forEach(({ root, derivedCount, matchedDerivedCount }, index) => {
      if (!overrides.has(root.id)) return;
      overrides.set(root.id, {
        queryKey, queryId, groupIndex: window.offset + index, derivedCount, matchedDerivedCount,
      });
    });
  }

  function recordLoaded() {
    const current = query().current();
    if (current) for (const window of current.windows) stored(window, current.key, current.id);
  }

  function records() {
    const current = query().current();
    if (!current) return [];
    return [...overrides.values()].filter((item): item is PlacedGroup =>
      item !== null && item.queryId === current.id && item.queryKey === current.key);
  }

  function byWindow() {
    const result = new Map<number, ToggledRootGroup[]>();
    for (const record of records()) {
      const index = Math.floor(record.groupIndex / windowSize);
      const group = result.get(index);
      if (group) group.push(record);
      else result.set(index, [record]);
    }
    return result;
  }

  function open(rootId: string) {
    if (expandAll) overrides.delete(rootId);
    else if (!overrides.has(rootId)) {
      overrides.set(rootId, null);
      recordLoaded();
    }
  }

  function toggle(group: RootGroup) {
    const id = group.root.id;
    // Collapsing releases the derived list. Reopening retries a failed read.
    if (expanded(group) || query().current()?.entries.get(id)?.status === "error") query().dropEntries(id);
    if (!overrides.delete(id)) {
      overrides.set(id, null);
      recordLoaded();
    }
  }

  function setAll(open: boolean) {
    expandAll = open;
    overrides.clear();
    if (!open) query().dropEntries();
    resetMeasurements();
  }

  return {
    state, searching, expanded, stored, records, byWindow, open, toggle, setAll,
    get canExpand() { return !expandAll || overrides.size > 0; },
    get canCollapse() { return expandAll || overrides.size > 0; },
  };
}

export const RootExpansion = { create };
