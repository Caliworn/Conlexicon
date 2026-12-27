// Own the rail, its hover read and the two stages of a tick jump. The
// current query, expansion decisions and selection belong to the caller.
import { isCompositionKey } from "../core/dom.ts";
import { aText } from "../core/i18n.ts";
import { VirtualList, type VirtualController } from "./virtual-list.ts";
import { EntryRowLayout, type EntryRow } from "./entry-row-layout.ts";
import { ListSegments, type Segment } from "./list-segments.ts";
import type { createListOverview } from "../workspace/list-overview.ts";
import type { EntryQuery } from "../workspace/entry-query.ts";
import type { RootGroupQuery } from "../workspace/root-group-query.ts";
import type { RootExpansionState, ToggledRootGroup } from "../../lib/root-group-layout.mts";
import * as listNavigator from "../../lib/list-navigator.mts";

type Query = NonNullable<ReturnType<EntryQuery["current"] | RootGroupQuery["current"]>>;
interface Options {
  elements(): { entryListUpdateFrame: HTMLElement; entryList: HTMLElement };
  createOverview: typeof createListOverview;
  active(): boolean;
  roots(): boolean;
  query(): Query | null;
  expansion(): RootExpansionState;
  toggles(): ToggledRootGroup[];
  abandonSelectionScroll(): void;
}

function create<V>(list: VirtualController<EntryRow, V>, options: Options) {
  let disposed = false;
  // Both modes use one navigator; results without an overview still get a thumb.
  let rail: listNavigator.ListNavigator<Segment> | null = null;
  let holding = false;
  let layout = EntryRowLayout.layoutRows([]);
  const listOverview = options.createOverview(sync);
  const projectSegments = ListSegments.create();
  // A tick press waiting for its window to load.
  type Jump = { kind: "entry" | "root"; index: number; query: Query };
  let waiting: Jump | null = null;
  let aligning: Jump | null = null;

  function cancel() {
    waiting = null;
    aligning = null;
  }

  // Normal mode positions by result index: an entry covers one result and an
  // unloaded window its whole range. Root mode rows carry a weight instead, their
  // estimated height (lib/root-group-layout.mts), and cover that much each.
  function layoutRows() {
    const { items } = list;
    if (layout.items !== items) {
      layout = EntryRowLayout.layoutRows(items);
    }
    return { rows: layout.rows, offsets: list.offsets, total: layout.total };
  }

  function setActive(active: boolean) {
    if (disposed || (!active && !rail)) return;
    rail ||= listNavigator.createListNavigator<Segment>({
      frame: options.elements().entryListUpdateFrame,
      list: options.elements().entryList,
      getLayout: layoutRows,
      renderWindow: () => list.renderWindow(),
      setLoadsHeld: (held) => {
        holding = held;
        if (held) {
          cancel();
          options.abandonSelectionScroll();
        }
      },
      requestOverview: hover,
      jumpToSegment: jump,
      formatCount: (buckets) => {
        const count = buckets.reduce((total, bucket) => total + bucket.items, 0);
        return options.roots()
          ? aText(`${count.toLocaleString()} 组`, `${count.toLocaleString()} ${count === 1 ? "group" : "groups"}`)
          : aText(`${count.toLocaleString()} 条`, `${count.toLocaleString()} ${count === 1 ? "entry" : "entries"}`);
      },
      formatPosition,
    });
    rail.setActive(active && options.active());
    if (active && options.active()) {
      sync();
    }
  }

  // The bubble's position. Normal mode counts results. Root mode positions by
  // weight but reads in groups: exact on a loaded row, and inside a window that
  // has not loaded an even share of its groups, which is approximate while its
  // groups differ in height (expand all, or a search).
  function formatPosition(index: number) {
    const { rows, total } = layoutRows();
    if (!options.roots()) {
      return `${Math.min(total, Math.floor(index) + 1).toLocaleString()} / ${total.toLocaleString()}`;
    }
    let low = 0;
    let high = rows.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (rows[middle].start <= index) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    const groupIndex = EntryRowLayout.rootIndex(list.items[low].value, (index - rows[low].start) / rows[low].count);
    const position = (groupIndex + 1).toLocaleString();
    const groups = (EntryRowLayout.rootIndex(list.items[rows.length - 1].value, 1) + 1).toLocaleString();
    return aText(`${position} / ${groups} 组`, `${position} / ${groups} groups`);
  }

  // The group at the middle of the list's viewport. Locating an entry that
  // belongs to several root groups picks the group nearest to it.
  function nearestGroup() {
    const { container, offsets, items } = list;
    if (!items.length || !container) {
      return 0;
    }
    const position = container.scrollTop + container.clientHeight / 2;
    const index = VirtualList.indexAt(offsets, position);
    const height = offsets[index + 1] - offsets[index];
    return EntryRowLayout.rootIndex(items[index].value, height > 0 ? (position - offsets[index]) / height : 0);
  }

  // Only a hover can start an overview read. A new search or a 409 rebuild
  // has a new query object, even if its conditions match the previous one.
  function hover() {
    const query = options.query();
    if (options.active() && query?.status === "success") listOverview.hover(query, options.roots());
  }

  function sync() {
    if (!options.active()) return;
    const query = options.query();
    const result = query?.status === "success" ? listOverview.get(query, options.roots()) : null;
    rail?.setOverview(projectSegments(
      result, list.estimatedItemHeight, options.expansion(), result?.root ? options.toggles() : [],
    ));
  }

  // A tick press scrolls to the estimate at once, then lands on the segment's
  // first entry, or first root, once its window has loaded.
  function jump(bucket: Segment) {
    const query = options.query();
    if (!options.active() || query?.status !== "success" || !listOverview.get(query, options.roots())) return;
    options.abandonSelectionScroll();
    cancel();
    options.elements().entryList.scrollTop = listNavigator.scrollTopForIndex(layoutRows(), bucket.start);
    // Bound to the query it was made in: the same index in another query is another entry.
    waiting = { kind: options.roots() ? "root" : "entry", index: bucket.target, query };
    list.renderWindow();
    align();
  }

  function align() {
    if (waiting === null) {
      return;
    }
    if (waiting.query !== options.query()) {
      waiting = null;
      return;
    }
    const target = waiting;
    const index = list.items.findIndex(({ value }) => (
      value.kind === target.kind && (value.kind === "root" ? value.groupIndex : value.resultIndex) === target.index
    ));
    if (index < 0) {
      return;
    }
    waiting = null;
    // At the very top the row anchors measurement fixes; the stable scroll then
    // clears it of the top edge fade.
    options.elements().entryList.scrollTop = list.offsets[index];
    aligning = target;
    list.scrollStable(list.items[index].key, {
      alignStart: true,
      isCurrent: () => target === aligning && target.query === options.query() && options.active(),
    });
  }

  function init(signal: AbortSignal) {
    const { entryListUpdateFrame: frame } = options.elements();
    const interrupt = () => {
      cancel();
      options.abandonSelectionScroll();
    };
    // A wheel over the rail scrolls its sibling list. Listen on the
    // common frame so both paths revoke even a location still in flight.
    frame.addEventListener("wheel", event => {
      if (!event.ctrlKey && event.deltaY) interrupt();
    }, { signal, passive: true });
    frame.addEventListener("touchstart", interrupt, { signal, passive: true });
    frame.addEventListener("pointerdown", event => {
      if (event.button === 1) interrupt();
    }, { signal, passive: true });
    frame.addEventListener("keydown", event => {
      if (!isCompositionKey(event) && ["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        interrupt();
      }
    }, { signal, passive: true });
  }

  function empty() {
    layout = EntryRowLayout.layoutRows([]);
    setActive(false);
  }

  function reset() {
    cancel();
    listOverview.reset();
  }

  function dispose() {
    disposed = true;
    reset();
    rail?.dispose();
    rail = null;
    layout = EntryRowLayout.layoutRows([]);
  }

  return {
    init, empty, cancel, reset, nearestGroup, dispose,
    update() { rail?.update(); },
    retain(query: Query) { listOverview.retain(query, options.roots()); },
    show() { setActive(true); align(); },
    hide() { cancel(); setActive(false); },
    get holding() { return holding; },
    get dragging() { return rail?.dragging ?? false; },
  };
}

export const EntryNavigator = { create };
