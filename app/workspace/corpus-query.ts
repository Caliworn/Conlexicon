// One cache per dictionary snapshot. An in-place save updates group rows
// but invalidates searches: the item may have entered or left any result.
// Reads are bound to their source and exact slot, even when a query repeats.
import type { CorpusItemDetail } from "../../lib/api-contract.mts";
import type { DictionaryInstance } from "./entry-writes.ts";
import { readCorpusGroups, readCorpusPage } from "./corpus-api.ts";
import { estimateValueBytes } from "../../lib/query-page-cache.mts";

export const CORPUS_PAGE_SIZE = 100;
const MAX_PAGES = 5; // Match the entry windows, with visible pages exempt.
const MAX_BYTES = 12 * 1024 * 1024; // Same estimate and ceiling as detail reads.
type Status = "loading" | "success" | "error";
export type CorpusSlot = { kind: "item"; sourceKey: string; index: number };
export type CorpusListRow = CorpusSlot | { kind: "group"; name: string; count: number; collapsed: boolean };
interface Page {
  status: Status;
  items: CorpusItemDetail[];
  promise: Promise<void>;
  request: AbortController;
  stamp: number;
  bytes: number;
}
export interface CorpusSource {
  total: number | null;
  pages: Map<number, Page>;
  requested: Set<number>;
}
interface Events {
  ready(): Promise<void>;
  groupsChanged(): void;
  rowsChanged(): void;
  failed(error: unknown): void;
}
type Groups = Awaited<ReturnType<typeof readCorpusGroups>>["groups"];
export function createCorpusQuery(
  instance: DictionaryInstance, updatedAt: string, events: Events, api = { readCorpusGroups, readCorpusPage },
) {
  const sources = new Map<string, CorpusSource>();
  const controller = new AbortController();
  const visible = new Set<Page>();
  let protectedItems = new Set<string>();
  let search = "";
  let stamp = 0;
  let groups: Groups | null = null;
  let status: Status = "loading";
  let overview: Promise<void> | null = null;

  function loadGroups() {
    if (overview) return overview;
    status = "loading";
    overview = events.ready().then(async () => {
      if (controller.signal.aborted) return;
      let result;
      try {
        result = await api.readCorpusGroups(instance.id, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        status = "error";
        events.failed(error);
        events.rowsChanged();
        return;
      }
      if (controller.signal.aborted) return;
      groups = result.groups;
      status = "success";
      events.groupsChanged();
      events.rowsChanged();
    }).finally(() => { overview = null; });
    return overview;
  }

  function dropPage(source: CorpusSource, index: number) {
    const page = source.pages.get(index);
    if (!page) return;
    source.pages.delete(index);
    visible.delete(page);
    if (page.status === "loading") page.request.abort();
  }
  function forget(key: string) {
    const source = sources.get(key);
    if (!source) return;
    sources.delete(key);
    for (const index of source.pages.keys()) dropPage(source, index);
  }
  function dispose() {
    controller.abort();
    for (const key of sources.keys()) forget(key);
    protectedItems.clear();
    groups = null;
  }

  // Page budget is shared across group and search windows, including
  // in-flight pages. Touch only the overscan interval, not every placeholder.
  function trim() {
    let count = 0;
    let bytes = 0;
    const distant: { key: string; index: number; source: CorpusSource; page: Page }[] = [];
    for (const [key, source] of sources) {
      for (const [index, page] of source.pages) {
        count++;
        bytes += page.bytes;
        if (visible.has(page) || (key === search && source.total === null)) continue;
        if (key.startsWith("group:") && page.items.some(item => protectedItems.has(item.id))) continue;
        distant.push({ key, index, source, page });
      }
    }
    if (count <= MAX_PAGES && bytes <= MAX_BYTES) return;
    for (const { key, source, index, page } of distant.sort((a, b) => a.page.stamp - b.page.stamp)) {
      if (count <= MAX_PAGES && bytes <= MAX_BYTES) break;
      dropPage(source, index);
      if (!source.pages.size && key !== search) sources.delete(key);
      bytes -= page.bytes;
      count--;
    }
  }

  function sourceFor(key: string) {
    let source = sources.get(key);
    if (!source) {
      source = { total: null, pages: new Map(), requested: new Set() };
      sources.set(key, source);
    }
    return source;
  }
  function ensure(key: string, index: number): Page {
    const source = sourceFor(key);
    const cached = source.pages.get(index);
    if (cached) {
      cached.stamp = ++stamp;
      return cached;
    }
    const query = {
      offset: String(index * CORPUS_PAGE_SIZE), limit: String(CORPUS_PAGE_SIZE),
      ...key.startsWith("search:") ? { q: key.slice("search:".length) } : { group: key.slice("group:".length) },
    };
    const request = new AbortController();
    const owns = () => !controller.signal.aborted && sources.get(key) === source && source.pages.get(index) === page;
    const promise = api.readCorpusPage(instance.id, query, request.signal).then(result => {
      if (!owns()) return;
      page.status = "success";
      page.items = result.items;
      page.bytes = estimateValueBytes(result.items);
      source.total = result.pageInfo.total;
      if (key === search || visible.has(page)) events.rowsChanged();
      trim();
    }, (error: unknown) => {
      if (!owns()) return;
      page.status = "error";
      if (key === search || visible.has(page)) {
        events.failed(error);
        events.rowsChanged();
      }
      trim();
    });
    const page: Page = { status: "loading", items: [], promise, request, stamp: ++stamp, bytes: 0 };
    source.pages.set(index, page);
    source.requested.add(index);
    return page;
  }
  function load(key: string, index: number) {
    if (controller.signal.aborted) return Promise.resolve();
    return ensure(key, index).promise;
  }

  function searchFor(key: string) {
    if (controller.signal.aborted) return;
    if (key !== search) {
      const earlier = sources.get(search);
      if (earlier && (earlier.total === null || !earlier.pages.size)) forget(search);
      search = key;
    }
    if (!key) return;
    const source = sourceFor(key);
    if (source.total === null) ensure(key, 0);
    return source;
  }
  function retry(key: string, index: number) {
    const source = sources.get(key);
    if (source?.pages.get(index)?.status === "error") dropPage(source, index);
  }

  function range(rows: CorpusListRow[], keep: string[]) {
    if (controller.signal.aborted) return;
    visible.clear();
    protectedItems = new Set(keep.filter(Boolean));
    const slots = new Map<Page, { key: string; index: number }>();
    for (const row of rows) {
      if (row.kind !== "item") continue;
      const key = row.sourceKey;
      const index = Math.floor(row.index / CORPUS_PAGE_SIZE);
      const page = ensure(key, index);
      if (!visible.has(page)) slots.set(page, { key, index });
      visible.add(page);
    }
    // Ask for visible slots first. An evicted neighbour is reloaded only
    // when it returns to view, so prefetch and eviction cannot loop.
    for (const { key, index } of slots.values()) {
      const source = sources.get(key);
      if (!source?.total || visible.size >= MAX_PAGES) continue;
      for (const next of [index - 1, index + 1]) {
        if (next >= 0 && next * CORPUS_PAGE_SIZE < source.total && !source.requested.has(next)) ensure(key, next);
      }
    }
    trim();
  }

  function changedOrder(key: string) {
    const source = sources.get(key);
    source?.pages.forEach((page, index) => {
      if (page.status !== "success") dropPage(source, index);
    });
    for (const key of sources.keys()) if (key.startsWith("search:")) forget(key);
  }
  function updateItem(id: string, change: (item: CorpusItemDetail) => CorpusItemDetail, textChanged = false) {
    for (const [key, source] of sources) {
      if (textChanged && key.startsWith("search:")) {
        forget(key);
        continue;
      }
      for (const [index, page] of source.pages) {
        // An older request may still include the pre-save text or link count.
        if (page.status !== "success") {
          dropPage(source, index);
          continue;
        }
        const offset = page.items.findIndex(item => item.id === id);
        if (offset >= 0) {
          page.items[offset] = change(page.items[offset]);
          page.bytes = estimateValueBytes(page.items);
        }
      }
      if (!source.pages.size && key !== search) sources.delete(key);
    }
  }

  return {
    dictionaryId: instance.id, instance, syncedUpdatedAt: updatedAt, moveEpoch: 0,
    get status() { return status; },
    get groups() { return groups; },
    sources, loadGroups, load, searchFor, retry, range, changedOrder, updateItem, forget, dispose,
  };
}
export type CorpusQuery = ReturnType<typeof createCorpusQuery>;
