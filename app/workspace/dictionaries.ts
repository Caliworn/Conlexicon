// The index and loaded modules share one ordered set of snapshots. A
// replacement gets a new identity even when its ID and timestamp match.
import type {
  ApiResponse, CorpusSaveResponse, DictionaryIndexRow, DictionaryWorkspace,
  SettingsSaveResponse, TagRegistryChangeResponse, TagUsageRow,
} from "../../lib/api-contract.mts";
import { ensureEntityId, normalizeDictionarySettings, normalizeDocs } from "../../lib/dictionary-data-model.mts";
import { normalizeMorphology } from "../../lib/morphology-model.mts";
import { t } from "../core/i18n.ts";
import { validCounts } from "./receipts.ts";
import { readDictionaryIndex, readDictionaryWorkspace } from "./dictionary-api.ts";
import type { TagPreferences } from "./tag-api.ts";
import type { EntryReads } from "./entry-reads.ts";
import { createEntryWrites, type DictionaryInstance } from "./entry-writes.ts";

type Slot =
  | { snapshot: DictionaryIndexRow; instance?: undefined }
  | { snapshot: DictionaryWorkspace; instance: DictionaryInstance };
// A confirmed write contains complete fields. Recovery reads can come
// from an older dictionary, so both pass through the same normalization.
type Workspace = ApiResponse<"GET /api/dictionaries/:id">;
export type WorkspaceModule<K extends "settings" | "docs" | "morphology"> = Pick<Workspace, "id" | "updatedAt" | K>;
type ModuleSave = WorkspaceModule<"docs"> | WorkspaceModule<"settings"> | WorkspaceModule<"morphology">;
type CorpusChange = CorpusSaveResponse
  | ApiResponse<"POST /api/dictionaries/:id/corpus/items/:itemId/move">
  | ApiResponse<"POST /api/dictionaries/:id/corpus/groups/rename">
  | ApiResponse<"DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId">
  | ApiResponse<"DELETE /api/dictionaries/:id/corpus/items/:itemId">;
type Profile = ApiResponse<"PUT /api/dictionaries/:id/meta">;
type Version = Pick<DictionaryWorkspace, "id" | "updatedAt">;
type Changes = Partial<Pick<DictionaryWorkspace, "summary" | "tagRegistry" | "settings" | "docs" | "morphology">>;

// Only the query owners can render or start a read. Write-back decides which
// existing results are invalid, and asks the owners to resume once its data is
// in place: a receipt can arrive after its page has given way to the editor.
type DictionaryCache = { invalidateDictionary(id: string): void };
interface Reads {
  activeId(): string;
  // What was read from the dictionary's entries, apart from the open entry.
  lists: readonly DictionaryCache[];
  entryReads: Pick<EntryReads, "invalidateDetails" | "invalidateRelations" | "cacheDetail">;
  resetEntries(): void;
  resetTags(): void;
  resetRoots(): void;
  resumeEntries(): void;
  loadedTagUsageRows(): TagUsageRow[] | null;
  setTagUsageRows(dictionary: DictionaryWorkspace, rows: TagUsageRow[]): void;
  renderCounts(dictionary: DictionaryWorkspace, tagsChanged?: boolean): void;
}

function profile({ id, name, language, description, createdAt, updatedAt }: Profile) {
  return { id, name: name || t("unnamedDictionary"), language, description, createdAt, updatedAt };
}

function load(source: Workspace): Slot {
  const snapshot = {
    ...profile(source), summary: source.summary,
    settings: normalizeDictionarySettings(source.settings),
    tagRegistry: source.tagRegistry,
    docs: normalizeDocs(source.docs),
    morphology: normalizeMorphology(source.morphology, { ensureEntityId }),
  };
  return { snapshot, instance: { id: source.id } };
}

export function createDictionaries(reads: Reads, read = readDictionaryWorkspace, readIndex = readDictionaryIndex) {
  const lifetime = new AbortController();
  const readSignal = (signal = AbortSignal.timeout(30_000)) => AbortSignal.any([lifetime.signal, signal]);
  let records = new Map<string, Slot>();
  const list = () => Array.from(records.values(), (row) => row.snapshot);
  const get = (id: string) => records.get(id)?.snapshot;
  // A retired profile is still listed in the manager until refresh.
  // Only an active instance has editable modules.
  function workspace(id: string) {
    const row = records.get(id);
    return row?.instance ? row.snapshot : null;
  }
  const instance = (id: string) => records.get(id)?.instance;
  const loaded = (token: DictionaryInstance | undefined) => token !== undefined && instance(token.id) === token;

  // A stale list cursor proves another client wrote. Take only the counts
  // from the lightweight index, never a new workspace or the filtered total.
  // Keep updatedAt so that a later full refresh still reloads changed modules.
  const recounts = new WeakMap<DictionaryInstance, symbol>();
  async function refreshCounts(token: DictionaryInstance | undefined) {
    if (!token || !loaded(token)) return;
    const before = get(token.id)?.summary;
    const request = Symbol();
    recounts.set(token, request);
    try {
      const index = await readIndex(readSignal());
      const row = records.get(token.id);
      if (row?.instance !== token || row.snapshot.summary !== before || recounts.get(token) !== request) return;
      const summary = index.dictionaries.find(item => item.id === token.id)?.summary;
      if (!summary || !validCounts(summary)) return;
      row.snapshot = { ...row.snapshot, summary };
      reads.renderCounts(row.snapshot);
    } catch (error) {
      if (loaded(token) && recounts.get(token) === request) console.error("Could not refresh dictionary counts", error);
    }
  }

  function invalidate(id: string, { preserveSelection = false } = {}) {
    for (const list of reads.lists) list.invalidateDictionary(id);
    reads.entryReads.invalidateDetails(id, preserveSelection);
  }

  function forgetInstance(id: string) {
    invalidate(id);
    reads.entryReads.invalidateRelations(id);
  }

  function resetEntries(id: string) {
    reads.entryReads.invalidateRelations(id);
    if (id !== reads.activeId()) return;
    reads.resetEntries();
    reads.resetTags();
    reads.resetRoots();
  }

  function resumeEntries(id: string) {
    if (id === reads.activeId()) reads.resumeEntries();
  }

  // The list's query carries the dictionary version, so it has to run again
  // even when the change did not touch any entry.
  function changed(id: string, affectsEntries: boolean) {
    if (affectsEntries) resetEntries(id);
    resumeEntries(id);
  }

  // Fetch first. If loading fails, the previous editor, its instance and
  // its cached reads must still refer to the same dictionary.
  async function refresh(index: Pick<ApiResponse<"GET /api/state">, "activeDictionaryId" | "dictionaries">, signal?: AbortSignal) {
    if (lifetime.signal.aborted) return;
    const active = index.dictionaries.find((row) => row.id === index.activeDictionaryId);
    const previous = records.get(index.activeDictionaryId);
    const fresh = active && (!previous?.instance || previous.snapshot.updatedAt !== active.updatedAt)
      ? await read(active.id, readSignal(signal)) : undefined;
    if (lifetime.signal.aborted) return;
    const next = new Map<string, Slot>();
    for (const row of index.dictionaries) {
      const current = records.get(row.id);
      if (fresh && fresh.id === row.id) {
        next.set(row.id, load(fresh));
      } else if (current?.instance && current.snapshot.updatedAt === row.updatedAt) {
        next.set(row.id, { instance: current.instance, snapshot: { ...current.snapshot, ...profile(row), summary: row.summary } });
      } else {
        next.set(row.id, { snapshot: { ...profile(row), summary: row.summary } });
      }
    }
    for (const [id, current] of records) {
      if (!next.has(id) || current.instance !== next.get(id)?.instance) forgetInstance(id);
    }
    records = next;
  }

  function adopt(created: ApiResponse<"POST /api/dictionaries">) {
    if (lifetime.signal.aborted) return;
    forgetInstance(created.id);
    records.set(created.id, load({ ...created, summary: { entryCount: 0, rootCount: 0 } }));
  }

  function retire(id: string) {
    // The old profile may remain visible until the index refresh succeeds.
    const current = records.get(id);
    if (current) records.set(id, { snapshot: current.snapshot });
    forgetInstance(id);
  }

  function profileSaved(saved: Profile) {
    const row = records.get(saved.id);
    if (!row) return;
    invalidate(saved.id);
    row.snapshot = { ...row.snapshot, ...profile(saved) };
    changed(saved.id, false);
  }

  function update(token: DictionaryInstance, { id, updatedAt }: Version, changes: Changes = {}) {
    const row = records.get(id);
    if (!row?.instance || row.instance !== token) return null;
    invalidate(id);
    row.snapshot = { ...row.snapshot, updatedAt, ...changes };
    return row.snapshot;
  }

  // A module response only replaces that module. A document write does
  // not change the rows, tags or relations of entries already on screen.
  function moduleSaved(token: DictionaryInstance, saved: ModuleSave) {
    const changes = "docs" in saved ? { docs: normalizeDocs(saved.docs) }
      : "settings" in saved ? { settings: normalizeDictionarySettings(saved.settings) }
        : { morphology: normalizeMorphology(saved.morphology, { ensureEntityId }) };
    const dictionary = update(token, saved, changes);
    if (dictionary) changed(token.id, !("docs" in saved));
    return dictionary;
  }

  // A lost unlink or deletion receipt may hide changes to entry examples.
  // Drop affected projections without guessing a new timestamp or importing
  // an entire workspace over live drafts.
  function invalidateLinkedEntries(token: DictionaryInstance) {
    if (!loaded(token)) return;
    invalidate(token.id);
    changed(token.id, true);
  }

  function corpusChanged(token: DictionaryInstance, saved: CorpusChange) {
    const dictionary = update(token, saved);
    const affectsEntries = "entryId" in saved
      || ("entryIds" in saved && saved.entryIds.length > 0)
      || ("item" in saved && saved.item.linkCount > 0);
    if (dictionary) changed(token.id, affectsEntries);
    return dictionary;
  }

  // Refresh only the part that may have been written. A later receipt can
  // replace our snapshot during this read, even for the same instance.
  async function reconcileTags(token: DictionaryInstance, preference?: keyof TagPreferences) {
    const signal = readSignal();
    while (loaded(token)) {
      const current = workspace(token.id);
      if (!current) return null;
      const fresh = await read(token.id, signal);
      if (!loaded(token)) return null;
      if (get(token.id) !== current) continue;
      if (preference && typeof fresh.settings[preference] !== typeof current.settings[preference]) {
        throw new Error("Missing tag preference in dictionary workspace");
      }
      const changes = preference
        ? { settings: { ...current.settings, [preference]: fresh.settings[preference] } }
        : { tagRegistry: fresh.tagRegistry };
      const dictionary = update(token, fresh, changes);
      if (dictionary) changed(token.id, true);
      return dictionary;
    }
    return null;
  }

  function tagsChanged(token: DictionaryInstance, saved: TagRegistryChangeResponse) {
    const tagRegistry = saved.tagRegistry.map(({ entryCount: _count, ...row }) => row);
    const dictionary = update(token, saved, { tagRegistry });
    if (dictionary) {
      resetEntries(token.id);
      if (token.id === reads.activeId()) reads.setTagUsageRows(dictionary, saved.tagRegistry);
      resumeEntries(token.id);
    }
    return dictionary;
  }

  function tagPreferencesSaved(token: DictionaryInstance, saved: SettingsSaveResponse) {
    // A preference does not change usage. Reuse a completed read for this
    // version only. Pending or failed reads have no counts to publish.
    const rows = token.id === reads.activeId() ? reads.loadedTagUsageRows() : null;
    const dictionary = update(token, saved, { settings: normalizeDictionarySettings(saved.settings) });
    if (dictionary) {
      resetEntries(token.id);
      if (rows) reads.setTagUsageRows(dictionary, rows);
      resumeEntries(token.id);
    }
    return dictionary;
  }

  const entries = createEntryWrites({
    loaded,
    snapshot: get,
    readMetadata: read,
    merge(token, { updatedAt, summary, tagRegistry }) {
      // A metadata read can include other modules. Only take the entry
      // write's shared fields, leaving all other snapshots untouched.
      update(token, { id: token.id, updatedAt }, { summary, ...(tagRegistry && { tagRegistry }) });
    },
    // The caches were already dropped. Keeping the old version lets the next
    // index refresh load the modules that this read does not take over.
    recount(token, { summary, tagRegistry }) {
      const row = records.get(token.id);
      if (!row?.instance) return;
      row.snapshot = { ...row.snapshot, ...(summary && { summary }), ...(tagRegistry && { tagRegistry }) };
      reads.renderCounts(row.snapshot, Boolean(tagRegistry));
    },
    cacheDetail: reads.entryReads.cacheDetail,
    invalidate,
    resetReads: resetEntries,
    resumeReads: resumeEntries,
  });

  function beginIpaBatch(token: DictionaryInstance, signal?: AbortSignal) {
    const record = entries.beginChange(token, signal);
    return (result: ApiResponse<"POST /api/dictionaries/:id/entries/batch">) => {
      // A preview or an empty run has no version or counts to publish.
      if ("summary" in result && result.id === token.id) return record(result);
    };
  }

  return {
    dispose() {
      records.clear();
      lifetime.abort();
    },
    list, get, workspace, instance, loaded, refresh, refreshCounts, adopt, retire, profileSaved,
    entries, beginIpaBatch, moduleSaved, corpusChanged, invalidateLinkedEntries, reconcileTags, tagsChanged, tagPreferencesSaved,
  };
}

export type Dictionaries = ReturnType<typeof createDictionaries>;
