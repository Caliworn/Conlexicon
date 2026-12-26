// The windows of a paged result list, shared by the plain list and root mode.
// How tall a window is belongs to the view (lib/query-window-heights.mts).
const MAX_LOADED = 5;

export interface QueryWindow<Item> {
  index: number;
  offset: number;
  status: "unloaded" | "loading" | "success" | "evicted";
  items: Item[];
}

export function createQueryWindow<Item>(index = 0, size = 0): QueryWindow<Item> {
  return { index, offset: index * size, status: "unloaded", items: [] };
}

// The first window tells the total, and with it how many windows there are.
export function addRemainingWindows(windows: QueryWindow<unknown>[], total: number, size: number) {
  while (windows.length * size < total) windows.push(createQueryWindow(windows.length, size));
}

export function loadedItems<Item>(windows: readonly QueryWindow<Item>[]): Item[] {
  return windows.flatMap((window) => window.items);
}

// The windows in view that are not loaded, then their neighbours if they were
// never read. The server answers one query at a time, so what is in view goes first.
export function windowsToRead<Item>(windows: readonly QueryWindow<Item>[], visible: ReadonlySet<number>, prefetch = true) {
  const inView = windows.filter(({ index, status }) => visible.has(index) && (status === "unloaded" || status === "evicted"));
  // A local write can make this cursor stale before the response reaches
  // the user. Still load visible rows, but postpone speculative reads.
  if (!prefetch) return inView;
  const beside = windows.filter(({ index, status }) => (
    !visible.has(index) && status === "unloaded" && (visible.has(index - 1) || visible.has(index + 1))
  ));
  return [...inView, ...beside];
}

// The dictionary was written to since the first window was read.
export function cursorExpired(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "query_cursor_stale";
}

/* Drops the loaded windows farthest from `near`, those in view, until few
   enough are left. A window in view or with a kept item stays. */
export function evictDistantWindows<Item>(
  windows: readonly QueryWindow<Item>[], near: ReadonlySet<number>,
  { keep, evicted }: { keep(item: Item): boolean; evicted?(items: Item[]): void },
) {
  const loaded = windows.filter((window) => window.status === "success");
  const excess = loaded.length - MAX_LOADED;
  if (excess <= 0) return;
  const indexes = near.size ? [...near] : [loaded[loaded.length - 1].index];
  const center = indexes.reduce((sum, index) => sum + index, 0) / indexes.length;
  loaded
    .filter((window) => !near.has(window.index) && !window.items.some(keep))
    .sort((left, right) => Math.abs(right.index - center) - Math.abs(left.index - center))
    .slice(0, excess)
    .forEach((window) => {
      evicted?.(window.items);
      window.items = [];
      window.status = "evicted";
    });
}

// Sends one first-window request at a time and, of those that arrive meanwhile,
// only the latest. The server answers queries one after another and cannot drop
// one it has received, so every prefix typed during a slow search would
// otherwise queue a full scan whose result nobody reads. A task returns its
// request's promise, or nothing when its query has been replaced.
export function createLatestRequestGate() {
  type Task = () => Promise<unknown> | null;
  let inFlight = false;
  let waiting: Task | null = null;
  return function run(task: Task) {
    if (inFlight) {
      waiting = task;
      return;
    }
    const request = task();
    if (!request) return;
    inFlight = true;
    void request.finally(() => {
      inFlight = false;
      const next = waiting;
      waiting = null;
      if (next) run(next);
    });
  };
}
