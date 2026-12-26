// One registry feeds the tag table, the part filter and template matching.
// A session can show a read, a failure, or the rows of an accepted write.
// The current record itself is the ticket: even a late error must own it.
import type { DictionaryIndexRow, TagUsageRow } from "../../lib/api-contract.mts";
import type { DictionaryInstance } from "./entry-writes.ts";
import type { ListCache } from "./list-cache.ts";
import { readTagUsage } from "./tag-api.ts";

type Dictionary = Pick<DictionaryIndexRow, "id" | "updatedAt">;
interface Environment {
  dictionary(): Dictionary | null;
  instance(): DictionaryInstance | undefined;
  online(): boolean;
  changed(): void;
}
export interface TagUsage {
  status: "idle" | "loading" | "success" | "error";
  rows: TagUsageRow[];
}

export function createTagUsage(env: Environment, pages: ListCache, read = readTagUsage) {
  const lifetime = new AbortController();
  const identities = new WeakMap<DictionaryInstance, number>();
  let nextId = 0;
  let record: (TagUsage & { key: string }) | undefined;
  const idle: TagUsage = { status: "idle", rows: [] };

  function key(dictionary: Dictionary | null) {
    const owner = env.instance();
    if (!dictionary || owner?.id !== dictionary.id) return "";
    if (!identities.has(owner)) identities.set(owner, ++nextId);
    return "tag-usage\u0000" + JSON.stringify([identities.get(owner), owner.id, dictionary.updatedAt]);
  }
  function state(dictionary = env.dictionary()): TagUsage {
    return record && record.key === key(dictionary) ? record : idle;
  }
  function loaded(dictionary = env.dictionary()) {
    const result = state(dictionary);
    return result.status === "success" ? result.rows : null;
  }
  function parts(dictionary: Dictionary | null) {
    return loaded(dictionary)?.filter(row => row.partOfSpeech && row.entryCount > 0).map(row => row.tag) ?? null;
  }
  function reset() { record = undefined; }
  function accept(dictionary: Dictionary, rows: TagUsageRow[]) {
    const current = key(dictionary);
    if (current && current === key(env.dictionary())) record = { key: current, status: "success", rows };
  }
  function start(dictionary = env.dictionary()) {
    if (lifetime.signal.aborted || !env.online() || !dictionary) return reset();
    const cacheKey = key(dictionary);
    if (!cacheKey || record?.key === cacheKey || cacheKey !== key(env.dictionary())) return;
    const cached = pages.get(cacheKey);
    if (cached && "rows" in cached) return accept(dictionary, cached.rows);
    const pending: TagUsage & { key: string } = { key: cacheKey, status: "loading", rows: [] };
    record = pending;
    const { id } = dictionary;
    void pages.load({ key: cacheKey, dictionaryId: id, load: () => read(id, lifetime.signal) }).then(
      result => {
        if (record !== pending || pending.key !== key(env.dictionary())) return;
        // Only tag-usage keys can reach this handler.
        if (!("rows" in result)) throw new Error("Unexpected cache payload for tag usage");
        accept(dictionary, result.rows);
        env.changed();
      },
      error => {
        if (record !== pending || pending.key !== key(env.dictionary())) return;
        record = { key: cacheKey, status: "error", rows: [] };
        console.error(error);
        env.changed();
      },
    );
  }
  function retry() {
    if (state().status !== "error") return;
    reset();
    start();
  }
  function dispose() { reset(); lifetime.abort(); }
  return { state, loaded, parts, start, retry, reset, accept, dispose };
}
