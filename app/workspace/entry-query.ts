// The plain list's query: which results it asks for, the windows loaded so far
// and where an entry is. The view draws, scrolls, and says what is in view.
import type { DictionaryIndexRow, SearchSummary } from "../../lib/api-contract.mts";
import { QueryPageCache } from "../../lib/query-page-cache.mts";
import type { EntryConditions } from "./entry-conditions.ts";
import type { EntryFilters } from "./entry-filters.ts";
import {
  ENTRY_WINDOW_SIZE, readEntryLocation, readEntryWindow,
  type EntryListQuery, type EntryWindow, type ListEntry,
} from "./entry-query-api.ts";
import { addRemainingWindows, createLatestRequestGate, createQueryWindow, evictDistantWindows, type QueryWindow } from "./query-windows.ts";

type Dictionary = Pick<DictionaryIndexRow, "id" | "updatedAt">;

interface Environment {
  dictionary(): Dictionary | null;
  // Its window stays loaded.
  selectedId(): string;
  // A new query is on its way and the rows on screen belong to the last one.
  started(): void;
  arrived(first: boolean): void;
  failed(): void;
  located(entryId: string, outcome: "loaded" | "missing" | "failed"): void;
  // The dictionary changed under the query. Its windows are gone.
  expired(): void;
}

interface Query extends EntryListQuery {
  id: number;
  key: string;
  dictionaryId: string;
  status: "loading" | "success" | "error";
  windows: QueryWindow<ListEntry>[];
  visible: ReadonlySet<number>;
  total: number;
  cursor: string;
  searchSummary: SearchSummary | null;
}

function cursorExpired(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "query_cursor_stale";
}

export function createEntryQuery(
  env: Environment, conditions: EntryConditions, filters: Pick<EntryFilters, "current" | "totalRecorder" | "recordCounts">,
  api = { readEntryWindow, readEntryLocation },
) {
  const pages = new QueryPageCache<EntryWindow>();
  const locations = new QueryPageCache<Awaited<ReturnType<typeof readEntryLocation>>>();
  const sendFirst = createLatestRequestGate();
  let state: Query | null = null;
  let locating: { query: Query; entryId: string } | null = null;
  let lastId = 0;

  function key() {
    const dictionary = env.dictionary();
    if (!dictionary) return "";
    const filter = filters.current();
    const filterKey = filter && ("filter" in filter
      ? [filter.filter, filter.searchScope]
      : [filter.resultSource, filter.category, filter.value, filter.scope]);
    return JSON.stringify([dictionary.id, dictionary.updatedAt, conditions.key(), filterKey]);
  }

  // The query for the conditions as they are now. Null while a typed search
  // waits for its delay, or a saved change for the list to start again.
  function current(): Readonly<Query> | null {
    return state && state.key === key() ? state : null;
  }

  function reset() {
    state = null;
    locating = null;
  }

  // Does nothing if the current conditions were asked for already, also if that failed.
  function start() {
    const dictionary = env.dictionary();
    if (!dictionary || current()) return;
    const filter = filters.current();
    const scope = filter && "filter" in filter ? filter.searchScope : null;
    const query: Query = {
      id: lastId += 1, key: key(), dictionaryId: dictionary.id, filter,
      search: { ...conditions.search(), ...scope }, sort: conditions.sort(),
      status: "loading", windows: [createQueryWindow()], visible: new Set([0]),
      total: 0, cursor: "", searchSummary: null,
    };
    const record = filter && "filter" in filter ? filters.totalRecorder(filter, query.search.text !== "") : null;
    state = query;
    locating = null;
    env.started();
    sendFirst(() => (state === query ? load(query, query.windows[0], record) : null));
  }

  async function load(query: Query, window: QueryWindow<ListEntry>, recordTotal: ((total: number) => void) | null = null) {
    const position = { cursor: query.cursor, offset: window.offset };
    window.status = "loading";
    let result: EntryWindow;
    try {
      result = await pages.load({
        key: `${query.key}\u0000${position.cursor}\u0000${position.offset}`,
        dictionaryId: query.dictionaryId,
        load: () => api.readEntryWindow(query.dictionaryId, query, position),
      });
    } catch (error) {
      if (state !== query || query.status === "error") return;
      if (cursorExpired(error)) {
        expire(query);
        return;
      }
      console.error(error);
      query.status = "error";
      query.windows = [];
      query.searchSummary = null;
      // There is no window left to put the entry in.
      locating = null;
      env.failed();
      return;
    }
    recordTotal?.(result.total);
    if (state !== query || query.status === "error") return;
    const first = query.status === "loading";
    store(query, window, result);
    if (locating && holds(window, locating.entryId)) locating = null;
    if (first) {
      query.status = "success";
      addRemainingWindows(query.windows, result.total, ENTRY_WINDOW_SIZE);
    }
    const selectedId = env.selectedId();
    evictDistantWindows(query.windows, query.visible, { keep: (entry) => entry.id === selectedId });
    env.arrived(first);
  }

  function holds(window: QueryWindow<ListEntry>, entryId: string) {
    return window.items.some((entry) => entry.id === entryId);
  }

  function store(query: Query, window: QueryWindow<ListEntry>, result: EntryWindow) {
    window.status = "success";
    window.items = result.items;
    query.total = result.total;
    query.cursor = result.cursor;
    query.searchSummary = result.searchSummary;
    if (result.resultSummary) filters.recordCounts(result.resultSummary);
  }

  function expire(query: Query) {
    invalidateDictionary(query.dictionaryId);
    reset();
    env.expired();
  }

  // The windows in view, and their neighbours if they were never read.
  // Without `load` this only notes them, as while the list is being dragged.
  function show(visible: ReadonlySet<number>, { load: wanted }: { load: boolean }) {
    const query = current() && state;
    if (query?.status !== "success") return;
    query.visible = visible;
    if (!wanted) return;
    // The server answers one query at a time, so ask for what is in view first.
    const inView = query.windows.filter(({ index }) => visible.has(index));
    const beside = query.windows.filter(({ index }) => !visible.has(index) && (visible.has(index - 1) || visible.has(index + 1)));
    for (const window of [...inView, ...beside]) {
      if (window.status === "unloaded" || (window.status === "evicted" && visible.has(window.index))) void load(query, window);
    }
  }

  // Loads the window with this entry. Nothing is reported if it is loaded, or
  // if another entry or query takes its place first. An answer that is no longer
  // wanted must not arrive: it would drop the windows now in view.
  function locate(entryId: string) {
    const query = current() && state;
    if (query?.status !== "success") return;
    if (locating?.entryId === entryId) return;
    locating = null;
    if (query.windows.some((window) => holds(window, entryId))) return;
    const target = { query, entryId };
    locating = target;
    void finishLocating(target);
  }

  // The entry is no longer wanted, and the next one to locate is not known yet.
  function abandonLocation() {
    locating = null;
  }

  async function finishLocating(target: { query: Query; entryId: string }) {
    const { query, entryId } = target;
    let result;
    try {
      result = await locations.load({
        key: `${query.key}\u0000${entryId}`,
        dictionaryId: query.dictionaryId,
        load: () => api.readEntryLocation(query.dictionaryId, query, entryId),
      });
    } catch (error) {
      if (locating !== target) return;
      if (cursorExpired(error)) {
        expire(query);
        return;
      }
      locating = null;
      console.error(error);
      if (current() === query) env.located(entryId, "failed");
      return;
    }
    if (locating !== target) return;
    locating = null;
    // The conditions have changed and the next query looks for the entry itself.
    if (current() !== query) return;
    // Another tab wrote to the dictionary. The position belongs to results that
    // differ from the loaded windows, even if there are as many of them.
    if (result.cursor !== query.cursor) {
      expire(query);
      return;
    }
    const { location } = result;
    if (!location.found) {
      env.located(entryId, "missing");
      return;
    }
    const window = query.windows[location.windowIndex];
    store(query, window, result);
    evictDistantWindows(query.windows, new Set([window.index]), { keep: (entry) => entry.id === entryId });
    env.located(entryId, "loaded");
  }

  function invalidateDictionary(id: string) {
    pages.invalidateDictionary(id);
    locations.invalidateDictionary(id);
  }

  // Forgets the results of the current conditions, so that start reads them again.
  function discard() {
    const prefix = `${key()}\u0000`;
    pages.invalidatePrefix(prefix);
    locations.invalidatePrefix(prefix);
    reset();
  }

  return { current, start, reset, discard, show, locate, abandonLocation, invalidateDictionary };
}

export type EntryQuery = ReturnType<typeof createEntryQuery>;
