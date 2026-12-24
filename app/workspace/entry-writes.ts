// The lifetime of a loaded dictionary is separate from the lifetime of an
// editor. A metadata update replaces the snapshot, an import the instance.
import type { CreateSourceResponse, EntryDetail, EntryWriteResponse } from "../../lib/api-contract.mts";

export interface DictionaryInstance {
  readonly id: string;
  // A data snapshot also has an ID, but a write replaces its updatedAt.
  readonly updatedAt?: never;
}

type EntryMetadata = Pick<EntryWriteResponse, "summary" | "tagRegistry"> & { updatedAt: string };
type Receipt = EntryWriteResponse | CreateSourceResponse;

interface EntryData {
  loaded(dictionary: DictionaryInstance): boolean;
  snapshot(id: string): EntryMetadata | undefined;
  readMetadata(id: string, signal: AbortSignal): Promise<EntryMetadata>;
  merge(dictionary: DictionaryInstance, metadata: EntryMetadata): void;
  recount(dictionary: DictionaryInstance, metadata: EntryMetadata): void;
  cacheDetail(id: string, entry: EntryDetail): void;
  invalidate(id: string, options: { preserveSelection: boolean }): void;
  resetReads(id: string): void;
}

export function createEntryWrites(data: EntryData) {
  // Several late replies can start reads against the same snapshot. Only
  // the read started last is known to include all of those commits.
  const latestRefresh = new WeakMap<DictionaryInstance, symbol>();

  function invalidate(dictionary: DictionaryInstance, preserveSelection: boolean) {
    if (!data.loaded(dictionary)) return;
    latestRefresh.delete(dictionary);
    data.invalidate(dictionary.id, { preserveSelection });
    data.resetReads(dictionary.id);
  }

  // Re-read the shared counts and tags. Null means that the read failed or a
  // later write, read or import has already replaced what it would update.
  async function readLatest(dictionary: DictionaryInstance, signal = AbortSignal.timeout(30_000)) {
    const { id } = dictionary;
    const current = data.snapshot(id);
    const refresh = Symbol();
    latestRefresh.set(dictionary, refresh);
    try {
      const metadata = await data.readMetadata(id, signal);
      return latestRefresh.get(dictionary) === refresh && data.loaded(dictionary) && current === data.snapshot(id)
        ? metadata : null;
    } catch (error) {
      // The result of the write itself is already settled. Do not retry it.
      console.error("Could not refresh dictionary counts after a write", error);
      return null;
    }
  }

  // An unconfirmed write may have reached disk. The counts are for comparison
  // with the list and do not show whether that write succeeded.
  function recover(dictionary: DictionaryInstance, preserveSelection: boolean) {
    if (!data.loaded(dictionary)) return;
    invalidate(dictionary, preserveSelection);
    void readLatest(dictionary).then((metadata) => {
      if (metadata) data.recount(dictionary, metadata);
    });
  }

  // Capture before dispatch. A late response can still update its own
  // dictionary, even if its editor has been closed or replaced.
  function beginChange(dictionary: DictionaryInstance, signal?: AbortSignal) {
    const { id } = dictionary;
    const before = data.snapshot(id);
    return async (change: EntryMetadata, details: readonly EntryDetail[] = []) => {
      if (!data.loaded(dictionary)) return;
      const current = data.snapshot(id);
      if (current !== before) {
        // Another write landed. Response order alone cannot determine which
        // summary or detail is newer. Re-read shared counts and tags, and
        // let the next detail request load the authoritative links.
        invalidate(dictionary, false);
        // A manual save and its refresh share one timeout budget.
        const metadata = await readLatest(dictionary, signal);
        if (!metadata) return;
        data.merge(dictionary, metadata);
      } else {
        data.merge(dictionary, change);
        for (const entry of details) data.cacheDetail(id, entry);
      }
      data.resetReads(id);
    };
  }

  function begin(dictionary: DictionaryInstance, signal?: AbortSignal) {
    const record = beginChange(dictionary, signal);
    return (saved: Receipt) => record(
      { updatedAt: saved.entry.updatedAt, summary: saved.summary, tagRegistry: saved.tagRegistry },
      "ownerEntry" in saved ? [saved.ownerEntry, saved.entry] : [saved.entry],
    );
  }

  return { begin, beginChange, recover };
}

export type EntryWrites = ReturnType<typeof createEntryWrites>;
