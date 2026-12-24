/* Heights of a query's windows in the entry list, kept by the view: the query
   itself only knows which windows are loaded. Each list mode has its own
   record, for one query at a time.

   A window that is not loaded is one placeholder row, as tall as the window
   last measured, or as estimated if it never was on screen. A window that
   replaces its placeholder keeps that height, so the rows below it do not move:
   its unmeasured rows are scaled to make up the difference. */
export interface QueryWindow {
  index: number;
  status: string;
}

interface WindowRecord {
  loaded: boolean;
  // Measured when the window was last evicted, 0 before that.
  height: number;
  // The placeholder's height a window has just replaced, until its scale is settled.
  reserved: number;
  scale: number;
}

export type QueryWindowHeights = ReturnType<typeof createQueryWindowHeights>;

export function createQueryWindowHeights() {
  let query: number | null = null;
  const records = new Map<number, WindowRecord>();

  // The next draw starts from estimates, as for a new query.
  function reset() {
    query = null;
    records.clear();
  }

  /* Call this before the rows of a draw replace the ones on screen. `shownHeight`
     is what a window takes up there, 0 if the list shows something else.
     A window's height is taken over only when it changes between loaded and
     placeholder, so drawing the same windows again changes nothing. */
  function sync<Window extends QueryWindow>(
    nextQuery: number,
    windows: readonly Window[],
    { shownHeight, estimate }: { shownHeight(index: number): number; estimate(window: Window): number },
  ) {
    if (query !== nextQuery) {
      reset();
      query = nextQuery;
    }
    windows.forEach((window) => {
      const loaded = window.status === "success";
      const record = records.get(window.index);
      if (!record) {
        // A query's first window replaces the previous list, not a placeholder.
        records.set(window.index, { loaded, height: 0, reserved: 0, scale: 1 });
        return;
      }
      if (record.loaded === loaded) return;
      record.loaded = loaded;
      const height = shownHeight(window.index) || record.height;
      if (loaded) {
        record.reserved = height || estimate(window);
        record.scale = 1;
      } else {
        record.height = height;
      }
    });
  }

  // 0 for a window that has not been measured.
  function measured(index: number): number {
    return records.get(index)?.height || 0;
  }

  function scale(index: number): number {
    return records.get(index)?.scale ?? 1;
  }

  // The windows that replaced a placeholder in this draw.
  function unsettled(): number[] {
    return [...records].filter(([, record]) => record.reserved).map(([index]) => index);
  }

  /* Rows with a cached height render at that height whatever their estimate, so
     only the others can make up the difference to the placeholder. Scaling every
     row by placeholder / natural would count the measured rows' deviation twice
     and leave a reloaded window taller or shorter than the placeholder. */
  function settle(index: number, { cached, uncached }: { cached: number; uncached: number }): number {
    const record = records.get(index);
    if (!record) return 1;
    const next = (record.reserved - cached) / uncached;
    record.scale = Number.isFinite(next) && next > 0 ? next : 1;
    record.reserved = 0;
    return record.scale;
  }

  return { reset, sync, measured, scale, unsettled, settle };
}
