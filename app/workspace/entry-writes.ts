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
  recount(dictionary: DictionaryInstance, metadata: Partial<Pick<EntryMetadata, "summary" | "tagRegistry">>): void;
  cacheDetail(id: string, entry: EntryDetail): void;
  invalidate(id: string, options: { preserveSelection: boolean }): void;
  resetReads(id: string): void;
  resumeReads(id: string): void;
}

export function createEntryWrites(data: EntryData) {
  // Several late replies can start reads against the same snapshot. Only
  // the read started last is known to include all of those commits.
  const latestRefresh = new WeakMap<DictionaryInstance, { tagsOnly: boolean }>();

  function invalidate(dictionary: DictionaryInstance, preserveSelection: boolean) {
    if (!data.loaded(dictionary)) return;
    latestRefresh.delete(dictionary);
    data.invalidate(dictionary.id, { preserveSelection });
    data.resetReads(dictionary.id);
  }

  // A later receipt can replace the counts without carrying the registry.
  // Check ownership and publish in the same continuation, before another
  // write or import has a chance to replace this snapshot.
  async function readLatest(dictionary: DictionaryInstance, apply: (metadata: EntryMetadata) => void,
    signal = AbortSignal.timeout(30_000)) {
    const { id } = dictionary;
    const refresh = { tagsOnly: false };
    latestRefresh.set(dictionary, refresh);
    for (;;) {
      const current = data.snapshot(id);
      let metadata: EntryMetadata;
      try {
        metadata = await data.readMetadata(id, signal);
      } catch (error) {
        // The result of the write itself is already settled. Do not retry it.
        console.error("Could not refresh dictionary counts and tags after a write", error);
        return;
      }
      if (latestRefresh.get(dictionary) !== refresh || !data.loaded(dictionary)) return;
      const latest = data.snapshot(id);
      if (refresh.tagsOnly) {
        // Registry writes replace the array. Only fill the gap left by a
        // receipt with no new tags, preserving newer counts and details.
        if (current?.tagRegistry === latest?.tagRegistry && metadata.tagRegistry) {
          data.recount(dictionary, { tagRegistry: metadata.tagRegistry });
        }
        return;
      }
      if (current === latest) return apply(metadata);
      // Another module was saved. Its reply has no counts, and its version
      // or tags may be newer than this result, so read once more.
    }
  }

  // An unconfirmed write may have reached disk. The counts are for comparison
  // with the list and do not show whether that write succeeded.
  function recover(dictionary: DictionaryInstance, preserveSelection: boolean) {
    if (!data.loaded(dictionary)) return;
    invalidate(dictionary, preserveSelection);
    // Discarding the draft can be the first step to another page or filter, so
    // there the caller decides whether this list is still wanted.
    if (preserveSelection) data.resumeReads(dictionary.id);
    void readLatest(dictionary, metadata => data.recount(dictionary, metadata));
  }

  // Capture before dispatch. A late response can still update its own
  // dictionary, even if its editor has been closed or replaced.
  // Afterwards the caller resumes the reads: a deleted entry is still selected
  // until its page has moved the selection.
  function beginDeletion(dictionary: DictionaryInstance, signal?: AbortSignal) {
    const { id } = dictionary;
    const before = data.snapshot(id);
    const refresh = latestRefresh.get(dictionary);
    return async (change: EntryMetadata, details: readonly EntryDetail[] = []) => {
      if (!data.loaded(dictionary)) return;
      if (data.snapshot(id) !== before || latestRefresh.get(dictionary) !== refresh) {
        // Another write landed, or one without a receipt may have. Response order alone cannot determine which
        // summary or detail is newer. Re-read shared counts and tags, and
        // let the next detail request load the authoritative links.
        invalidate(dictionary, false);
        // A manual save and its refresh share one timeout budget.
        await readLatest(dictionary, metadata => {
          data.merge(dictionary, metadata);
          data.resetReads(id);
        }, signal);
      } else {
        // This write began after any pending read, so its counts are newer.
        if (refresh && !change.tagRegistry) refresh.tagsOnly = true;
        else latestRefresh.delete(dictionary);
        data.merge(dictionary, change);
        for (const entry of details) data.cacheDetail(id, entry);
        data.resetReads(id);
      }
    };
  }

  function beginChange(dictionary: DictionaryInstance, signal?: AbortSignal) {
    const record = beginDeletion(dictionary, signal);
    return async (...change: Parameters<typeof record>) => {
      await record(...change);
      if (data.loaded(dictionary)) data.resumeReads(dictionary.id);
    };
  }

  function begin(dictionary: DictionaryInstance, signal?: AbortSignal) {
    const record = beginChange(dictionary, signal);
    return (saved: Receipt) => record(
      { updatedAt: saved.entry.updatedAt, summary: saved.summary, tagRegistry: saved.tagRegistry },
      "ownerEntry" in saved ? [saved.ownerEntry, saved.entry] : [saved.entry],
    );
  }

  return { begin, beginChange, beginDeletion, recover };
}

export type EntryWrites = ReturnType<typeof createEntryWrites>;
