// Root mode's query: the windows of root groups loaded so far, the derived
// entries of the open groups and where an entry is. The view decides which
// groups are open, draws, scrolls, and says what is in view.
import type { DerivedEntry, DictionaryIndexRow, RootGroup, RootWindowMetric, SearchSummary } from "../../lib/api-contract.mts";
import type { ListCache } from "./list-cache.ts";
import type { EntryConditions } from "./entry-conditions.ts";
import {
  addRemainingWindows, createLatestRequestGate, createQueryWindow, cursorExpired, evictDistantWindows,
  windowsToRead, type QueryWindow,
} from "./query-windows.ts";
import {
  ROOT_GROUP_WINDOW_SIZE, readRootGroupEntries, readRootGroupLocation, readRootGroupWindow,
  type RootGroupListQuery, type RootGroupResults, type RootGroupTarget,
} from "./root-group-query-api.ts";

type Dictionary = Pick<DictionaryIndexRow, "id" | "updatedAt">;
type Results = RootGroupResults | Awaited<ReturnType<typeof readRootGroupLocation>> | DerivedEntry[];

interface Environment {
  dictionary(): Dictionary | null;
  // The window of this group stays loaded.
  keep(rootId: string): boolean;
  // A new query is on its way and the rows on screen belong to the last one.
  started(): void;
  // These groups have a known place now. Windows far from view may go next.
  stored(window: Readonly<QueryWindow<RootGroup>>, queryKey: string, queryId: number): void;
  arrived(first: boolean): void;
  // The entries of an open group came, or could not be read.
  entriesArrived(): void;
  failed(): void;
  located(entryId: string, outcome: "loaded" | "missing" | "failed", rootId?: string): void;
  // The dictionary changed under the query. Its windows are gone.
  expired(): void;
}

interface GroupEntries {
  status: "loading" | "success" | "error";
  items: DerivedEntry[];
}

interface Query extends RootGroupListQuery {
  id: number;
  key: string;
  dictionaryId: string;
  status: "loading" | "success" | "error";
  windows: QueryWindow<RootGroup>[];
  metrics: RootWindowMetric[];
  // By root. A group that was closed, or whose window is gone, has none.
  entries: Map<string, GroupEntries>;
  visible: ReadonlySet<number>;
  total: number;
  cursor: string;
  searchSummary: SearchSummary | null;
}

// The cache is shared with other reads, so its owner drops a dictionary's results from it.
export function createRootGroupQuery(
  env: Environment, conditions: EntryConditions, pages: ListCache,
  api = { readRootGroupWindow, readRootGroupLocation, readRootGroupEntries },
) {
  const lifetime = new AbortController();
  const sendFirst = createLatestRequestGate();
  let state: Query | null = null;
  let locating: (RootGroupTarget & { query: Query }) | null = null;
  let lastId = 0;

  function key() {
    const dictionary = env.dictionary();
    return dictionary ? JSON.stringify([dictionary.id, dictionary.updatedAt, conditions.key()]) : "";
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

  // A dictionary replaced by an import can have the ID and the version of the old one.
  function invalidateDictionary(id: string) {
    if (state?.dictionaryId === id) reset();
  }

  // Does nothing if the current conditions were asked for already, also if that failed.
  function start() {
    if (lifetime.signal.aborted) return;
    const dictionary = env.dictionary();
    if (!dictionary || current()) return;
    const query: Query = {
      id: lastId += 1, key: key(), dictionaryId: dictionary.id,
      filter: null, search: conditions.search(), sort: conditions.sort(),
      status: "loading", windows: [createQueryWindow()], metrics: [], entries: new Map(), visible: new Set([0]),
      total: 0, cursor: "", searchSummary: null,
    };
    state = query;
    locating = null;
    env.started();
    sendFirst(() => (state === query ? load(query, query.windows[0]) : null));
  }

  // The kind of request is part of the key, so what is stored under it has its type.
  function read<Result extends Results>(query: Query, kind: string, name: string, load: () => Promise<Result>) {
    return pages.load({
      key: ["root-groups", query.key, kind, name].join("\u0000"), dictionaryId: query.dictionaryId, load,
    }) as Promise<Result>;
  }

  async function load(query: Query, window: QueryWindow<RootGroup>) {
    const position = { cursor: query.cursor, offset: window.offset };
    window.status = "loading";
    let result: RootGroupResults;
    try {
      result = await read(query, "window", `${position.cursor}\u0000${position.offset}`, () => (
        api.readRootGroupWindow(query.dictionaryId, query, position, lifetime.signal)));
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
    if (state !== query || query.status === "error") return;
    const first = query.status === "loading";
    store(query, window, result);
    if (locating && holds(window, locating.rootId || locating.entryId)) locating = null;
    if (first) {
      query.status = "success";
      addRemainingWindows(query.windows, result.total, ROOT_GROUP_WINDOW_SIZE);
    }
    evict(query, query.visible, env.keep);
    env.arrived(first);
  }

  function holds(window: QueryWindow<RootGroup>, rootId: string) {
    return window.items.some(({ root }) => root.id === rootId);
  }

  function store(query: Query, window: QueryWindow<RootGroup>, result: RootGroupResults) {
    window.status = "success";
    window.items = result.items;
    query.total = result.total;
    query.cursor = result.cursor;
    query.searchSummary = result.searchSummary;
    if (result.metrics.length) query.metrics = result.metrics;
    env.stored(window, query.key, query.id);
  }

  // The entries of a group go with its window.
  function evict(query: Query, near: ReadonlySet<number>, keep: (rootId: string) => boolean) {
    evictDistantWindows(query.windows, near, {
      keep: ({ root }) => keep(root.id),
      evicted: (groups) => groups.forEach(({ root }) => query.entries.delete(root.id)),
    });
  }

  function expire(query: Query) {
    pages.invalidateDictionary(query.dictionaryId);
    reset();
    env.expired();
  }

  /* The windows in view with their neighbours, and the entries of the open
     groups in view. Without `load` this only notes the windows, as while the
     list is being dragged past many open groups. */
  function show(visible: ReadonlySet<number>, { load: wanted, open, prefetch }: {
    load: boolean; open: readonly string[]; prefetch?: boolean;
  }) {
    const query = current() && state;
    if (query?.status !== "success") return;
    query.visible = visible;
    if (!wanted) return;
    for (const rootId of open) void readEntries(query, rootId);
    for (const window of windowsToRead(query.windows, visible, prefetch)) void load(query, window);
  }

  // Once for each time the group is opened, also if that failed.
  async function readEntries(query: Query, rootId: string) {
    if (query.entries.has(rootId)) return;
    const group: GroupEntries = { status: "loading", items: [] };
    query.entries.set(rootId, group);
    // The group may have been closed, and even opened again, in the meantime.
    const dropped = () => state !== query || query.entries.get(rootId) !== group;
    try {
      const items = await read(query, "entries", rootId, () => api.readRootGroupEntries(query.dictionaryId, query, rootId, lifetime.signal));
      if (dropped()) return;
      group.status = "success";
      group.items = items;
    } catch (error) {
      if (dropped()) return;
      console.error(error);
      group.status = "error";
    }
    env.entriesArrived();
  }

  // Closing a group, or opening one that failed, asks for its entries anew the
  // next time it is in view. Without a root, every group.
  function dropEntries(rootId?: string) {
    if (rootId === undefined) state?.entries.clear();
    else state?.entries.delete(rootId);
  }

  /* The root of the entry's group if that is loaded, and then the group's
     entries are on their way too. Otherwise "", and `located` names the root,
     unless another entry or query takes the place of this one first. An answer
     that is no longer wanted must not arrive: it would drop the windows now in
     view. `near` is only asked when any of the entry's groups will do. */
  function locate(entryId: string, { rootId = "", near }: { rootId?: string; near(): number }): string {
    const query = current() && state;
    if (query?.status !== "success") return "";
    const group = rootId || entryId;
    if (query.windows.some((window) => holds(window, group))) {
      locating = null;
      if (group !== entryId) void readEntries(query, group);
      return group;
    }
    const target = { query, entryId, rootId, near: rootId ? 0 : near() };
    if (locating?.entryId === entryId && locating.rootId === rootId && locating.near === target.near) return "";
    locating = target;
    void finishLocating(target);
    return "";
  }

  // The entry is no longer wanted, and the next one to locate is not known yet.
  function abandonLocation() {
    locating = null;
  }

  async function finishLocating(target: RootGroupTarget & { query: Query }) {
    const { query, entryId, rootId, near } = target;
    let result;
    try {
      result = await read(query, "location", [entryId, rootId, near].join("\u0000"), () => (
        api.readRootGroupLocation(query.dictionaryId, query, { entryId, rootId, near }, lifetime.signal)));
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
    // The nearest group is often on screen. Its window stays as it is then.
    const window = query.windows[location.windowIndex];
    if (window.status !== "success") {
      store(query, window, result);
      evict(query, new Set([window.index]), (root) => root === location.rootId);
    }
    env.located(entryId, "loaded", location.rootId);
  }

  function discard() {
    pages.invalidatePrefix(["root-groups", key(), ""].join("\u0000"));
    reset();
  }

  function dispose() {
    reset();
    lifetime.abort();
  }

  return { current, start, reset, discard, dispose, show, dropEntries, locate, abandonLocation, invalidateDictionary };
}

export type RootGroupQuery = ReturnType<typeof createRootGroupQuery>;
