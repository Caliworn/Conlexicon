import { shallowReactive } from "vue";

interface VirtualItem<T> {
  key: string;
  sizeCacheKey: string;
  value: T;
}
export interface EmptyList {
  title: string;
  body?: string;
}
export interface VisibleWindow<T> {
  before: number;
  after: number;
  rows: VirtualItem<T>[];
  empty: EmptyList | null;
}

// Keep the full set of keys, offsets, measurements and query windows outside
// reactivity. Publish just the overscan interval. A scroll within the same
// interval does no projection work, and an evicted card is not held here.
export function createViewport<T>() {
  const view = shallowReactive<VisibleWindow<T>>({ before: 0, after: 0, rows: [], empty: null });
  let previous = new Map<object, VirtualItem<T>>();
  function show<Raw>(items: VirtualItem<Raw>[], project: (row: Raw) => T, before: number, after: number) {
    const current = new Map<object, VirtualItem<T>>();
    const rows = items.map(item => {
      const retained = previous.get(item);
      const row = retained && retained.sizeCacheKey === item.sizeCacheKey ? retained : {
        key: item.key, sizeCacheKey: item.sizeCacheKey, value: project(item.value),
      };
      current.set(item, row);
      return row;
    });
    previous = current;
    view.before = before;
    view.after = after;
    view.empty = null;
    if (rows.length !== view.rows.length || rows.some((row, i) => row !== view.rows[i])) view.rows = rows;
  }
  function clear(empty: EmptyList) {
    previous.clear();
    view.rows = [];
    view.empty = empty;
    view.before = view.after = 0;
  }
  // A local draft can change a visible row while the underlying read is still
  // current. Keep the projection cache in sync without re-rendering the list.
  function update(key: string, project: (row: T) => T) {
    const row = view.rows.find(item => item.key === key);
    if (!row) return;
    row.value = project(row.value);
    view.rows = [...view.rows];
  }
  return { view, show, clear, update };
}
