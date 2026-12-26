// The selection belongs to navigation. Only its current read may publish a
// detail. The network can show a different entry, so relations are independent.
import type { DictionaryIndexRow, EntryDetail, EntryRelations } from "../../lib/api-contract.mts";
import { QueryPageCache } from "../../lib/query-page-cache.mts";
import { readEntry, readEntryRelations } from "./entry-api.ts";

type Dictionary = Pick<DictionaryIndexRow, "id" | "updatedAt">;

interface Environment {
  dictionary(): Dictionary | null;
  selectedId(): string;
  visible(): boolean;
  beginDetail(retain: boolean): void;
  endDetail(): void;
  refreshDetail(): void;
  refreshRelations(entryId: string): void;
}

type Outcome = { status: "success"; entry: EntryDetail } | { status: "error"; missing: boolean };
type Loading = { status: "loading"; retain: boolean; result: Promise<Outcome | null> };
type Selection = { dictionaryId: string; entryId: string; detail: Loading | Outcome };
type Relations =
  | { status: "idle" | "loading" | "error" }
  | { status: "success"; relation: EntryRelations };

type RelationRecord = { dictionaryId: string; state: Relations };
const RELATION_LIMIT = 24;
const relationKey = (dictionary: Dictionary, entryId: string) => JSON.stringify([dictionary.id, dictionary.updatedAt, entryId]);
const detailKey = (id: string, entryId: string) => JSON.stringify([id, entryId]);

export function createEntryReads(env: Environment, api = { readEntry, readEntryRelations }) {
  const lifetime = new AbortController();
  const details = new QueryPageCache<EntryDetail>({ maxEntries: 12, maxBytes: 12 * 1024 * 1024 });
  let selection: Selection | null = null;

  function selectedDetail(): Readonly<Loading | Outcome> | null {
    return selection && selection.dictionaryId === env.dictionary()?.id && selection.entryId === env.selectedId()
      ? selection.detail : null;
  }

  function selectedEntry() {
    const current = selectedDetail();
    return current?.status === "success" ? current.entry : null;
  }

  function resetDetail() {
    selection = null;
    env.endDetail();
  }

  function invalidateDetails(id: string, preserveSelection: boolean) {
    details.invalidateDictionary(id);
    // An unconfirmed write can keep the editor's last known detail. A
    // pending read, even for that same entry, predates the write.
    if (selection?.dictionaryId === id && !(preserveSelection && selection.detail.status === "success")) {
      resetDetail();
    }
  }

  // Write-back invalidates the dictionary before seeding confirmed rows.
  // Leave navigation, rendering and the decision to read relations to the caller.
  function cacheDetail(dictionaryId: string, entry: EntryDetail) {
    details.set(detailKey(dictionaryId, entry.id), entry, { dictionaryId });
    if (env.dictionary()?.id === dictionaryId && env.selectedId() === entry.id) {
      selection = { dictionaryId, entryId: entry.id, detail: { status: "success", entry } };
      env.endDetail();
    }
  }

  // A trial can read the same detail without changing the editor selection or
  // loading relations. Its retained result follows the same invalidations.
  function detailGeneration(dictionaryId: string) {
    return details.dictionaryGeneration(dictionaryId);
  }

  function loadDetail(dictionaryId: string, entryId: string) {
    return details.load({
      key: detailKey(dictionaryId, entryId),
      dictionaryId,
      load: () => api.readEntry(dictionaryId, entryId, lifetime.signal),
    });
  }

  function loadSelected(): Promise<Outcome | null> {
    if (lifetime.signal.aborted) return Promise.resolve(null);
    const dictionary = env.dictionary();
    const entryId = env.selectedId();
    if (!dictionary || !entryId) {
      resetDetail();
      return Promise.resolve(null);
    }
    const current = selectedDetail();
    if (current?.status === "success") {
      if (env.visible()) loadRelations(entryId);
      return Promise.resolve(current);
    }
    if (current?.status === "loading") return current.result;

    const dictionaryId = dictionary.id;
    const previous = selection?.dictionaryId === dictionaryId ? selection.detail : null;
    const retain = previous?.status === "success" || (previous?.status === "loading" && previous.retain);
    const read = loadDetail(dictionaryId, entryId);
    // Share one handled result per selection. In A -> B -> A the cache
    // reuses the HTTP request for A, but only the second A can publish it.
    const pending: Loading = {
      status: "loading", retain,
      result: read.then(
        (entry) => settle(pending, { status: "success", entry }),
        (error: unknown) => settle(pending, {
          status: "error",
          missing: error instanceof Error && "code" in error && error.code === "entry_not_found",
        }, error),
      ),
    };
    selection = { dictionaryId, entryId, detail: pending };
    env.beginDetail(retain);
    return pending.result;
  }

  function settle(pending: Loading, result: Outcome, error?: unknown) {
    if (selection?.detail !== pending) return null;
    if (selectedDetail() !== pending) {
      // A new draft can clear the target without issuing another read.
      // Its cancellation will find the cached success or retry the failure.
      resetDetail();
      return null;
    }
    selection.detail = result;
    env.endDetail();
    if (result.status === "error") console.error(error);
    // Keep the detail for the next visit. That visit resumes relations
    // and renders it, even if the request finished while hidden.
    if (env.visible()) {
      if (result.status === "success") loadRelations(selection.entryId);
      env.refreshDetail();
    }
    return result;
  }

  // Returning to the display after a write or a page switch can require
  // a fresh read. Only an explicit selection or edit retries a failure.
  function resumeSelection() {
    if (env.selectedId() && selectedDetail()?.status !== "error") void loadSelected();
  }

  const relations = new Map<string, RelationRecord>();

  function invalidateRelations(id: string) {
    for (const [key, record] of relations) {
      if (record.dictionaryId === id) relations.delete(key);
    }
  }

  function activeRelation(entryId: string) {
    const dictionary = env.dictionary();
    return dictionary && relations.get(relationKey(dictionary, entryId));
  }

  function relationState(entryId: string): Readonly<Relations> {
    return activeRelation(entryId)?.state ?? { status: "idle" };
  }

  function loadRelations(entryId: string) {
    const dictionary = env.dictionary();
    if (lifetime.signal.aborted || !dictionary || !entryId) return;
    const key = relationKey(dictionary, entryId);
    const cached = relations.get(key);
    if (cached) {
      relations.delete(key);
      relations.set(key, cached);
      return;
    }

    const record: RelationRecord = { dictionaryId: dictionary.id, state: { status: "loading" } };
    relations.set(key, record);
    if (relations.size > RELATION_LIMIT) relations.delete(relations.keys().next().value!);

    function finish(state: Relations, error?: unknown) {
      // A new import or eviction can reuse the same ID and timestamp.
      record.state = state;
      if (activeRelation(entryId) !== record) return;
      if (state.status === "error") console.error("Entry relations API unavailable.", error);
      env.refreshRelations(entryId);
    }

    api.readEntryRelations(dictionary.id, entryId, lifetime.signal).then(
      (relation) => finish({ status: "success", relation }),
      (error: unknown) => finish({ status: "error" }, error),
    );
  }

  return {
    dispose() {
      selection = null;
      details.clear();
      relations.clear();
      lifetime.abort();
    },
    selectedDetail, selectedEntry, loadSelected, resumeSelection, resetDetail, loadDetail, detailGeneration,
    loadRelations, relationState, invalidateDetails, invalidateRelations, cacheDetail,
  };
}

export type EntryReads = ReturnType<typeof createEntryReads>;
