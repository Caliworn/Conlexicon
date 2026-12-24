// The index and loaded modules share one ordered set of snapshots. A
// replacement gets a new identity even when its ID and timestamp match.
import type {
  ApiResponse, CorpusSaveResponse, DictionaryIndexRow, DictionaryWorkspace, DocsSaveResponse,
  MorphologySaveResponse, SettingsSaveResponse, TagRegistryChangeResponse, TagUsageRow,
} from "../../lib/api-contract.mts";
import { ensureEntityId, normalizeDictionarySettings, normalizeDocs } from "../../lib/dictionary-data-model.mts";
import { normalizeMorphology } from "../../lib/morphology-model.mts";
import { t } from "../core/i18n.js";
import { readDictionaryWorkspace } from "./dictionary-api.ts";
import type { EntryReads } from "./entry-reads.ts";
import { createEntryWrites, type DictionaryInstance } from "./entry-writes.ts";

type Slot =
  | { snapshot: DictionaryIndexRow; instance?: undefined }
  | { snapshot: DictionaryWorkspace; instance: DictionaryInstance };
type ModuleSave = DocsSaveResponse | SettingsSaveResponse | MorphologySaveResponse;
type CorpusChange = CorpusSaveResponse
  | ApiResponse<"POST /api/dictionaries/:id/corpus/items/:itemId/move">
  | ApiResponse<"POST /api/dictionaries/:id/corpus/groups/rename">
  | ApiResponse<"DELETE /api/dictionaries/:id/corpus/items/:itemId/links/:definitionId">
  | ApiResponse<"DELETE /api/dictionaries/:id/corpus/items/:itemId">;
type Profile = ApiResponse<"PUT /api/dictionaries/:id/meta">;
type Version = Pick<DictionaryWorkspace, "id" | "updatedAt">;
type Changes = Partial<Pick<DictionaryWorkspace, "summary" | "tagRegistry" | "settings" | "docs" | "morphology">>;

// Only the query owners can render or start a read. Write-back decides
// which existing results are invalid and whether the active view is affected.
type DictionaryCache = { invalidateDictionary(id: string): void };
type KeyedCache = Pick<Map<string, unknown>, "keys" | "delete">;
interface Reads {
  activeId(): string;
  pages: DictionaryCache;
  entryReads: Pick<EntryReads, "invalidateDetails" | "invalidateRelations" | "cacheDetail">;
  facts: KeyedCache;
  pendingFacts: KeyedCache;
  resetEntries(): void;
  resetTags(): void;
  resetRoots(): void;
  refreshActiveFilterFacts(): void;
  loadedTagUsageRows(): TagUsageRow[] | null;
  setTagUsageRows(dictionary: DictionaryWorkspace, rows: TagUsageRow[]): void;
  renderCounts(dictionary: DictionaryWorkspace): void;
}

function forgetKeys(cache: KeyedCache, prefix: string) {
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

function profile({ id, name, language, description, createdAt, updatedAt }: Profile) {
  return { id, name: name || t("unnamedDictionary"), language, description, createdAt, updatedAt };
}

function load(source: DictionaryWorkspace): Slot {
  const snapshot = {
    ...profile(source), summary: source.summary,
    settings: normalizeDictionarySettings(source.settings),
    tagRegistry: source.tagRegistry,
    docs: normalizeDocs(source.docs),
    morphology: normalizeMorphology(source.morphology, { ensureEntityId }),
  };
  return { snapshot, instance: { id: source.id } };
}

export function createDictionaries(reads: Reads, read = readDictionaryWorkspace) {
  let records = new Map<string, Slot>();
  const list = () => Array.from(records.values(), (row) => row.snapshot);
  const get = (id: string) => records.get(id)?.snapshot;
  const instance = (id: string) => records.get(id)?.instance;
  const loaded = (token: DictionaryInstance | undefined) => token !== undefined && instance(token.id) === token;

  function invalidate(id: string, { preserveSelection = false } = {}) {
    reads.pages.invalidateDictionary(id);
    reads.entryReads.invalidateDetails(id, preserveSelection);
    forgetKeys(reads.facts, id + "\u0000");
    forgetKeys(reads.pendingFacts, id + "\u0000");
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
    reads.refreshActiveFilterFacts();
  }

  // Fetch first. If loading fails, the previous editor, its instance and
  // its cached reads must still refer to the same dictionary.
  async function refresh(index: Pick<ApiResponse<"GET /api/state">, "activeDictionaryId" | "dictionaries">, signal?: AbortSignal) {
    const active = index.dictionaries.find((row) => row.id === index.activeDictionaryId);
    const previous = records.get(index.activeDictionaryId);
    const fresh = active && (!previous?.instance || previous.snapshot.updatedAt !== active.updatedAt)
      ? await read(active.id, signal) : undefined;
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
    if ("docs" in saved) return update(token, saved, { docs: normalizeDocs(saved.docs) });
    const dictionary = "settings" in saved
      ? update(token, saved, { settings: normalizeDictionarySettings(saved.settings) })
      : update(token, saved, { morphology: normalizeMorphology(saved.morphology, { ensureEntityId }) });
    if (dictionary) resetEntries(token.id);
    return dictionary;
  }

  function corpusChanged(token: DictionaryInstance, saved: CorpusChange) {
    const dictionary = update(token, saved);
    const affectsEntries = "entryId" in saved
      || ("entryIds" in saved && saved.entryIds.length > 0)
      || ("item" in saved && saved.item.linkCount > 0);
    if (dictionary && affectsEntries) resetEntries(token.id);
    return dictionary;
  }

  function tagsChanged(token: DictionaryInstance, saved: TagRegistryChangeResponse) {
    const tagRegistry = saved.tagRegistry.map(({ entryCount: _count, ...row }) => row);
    const dictionary = update(token, saved, { tagRegistry });
    if (dictionary) {
      resetEntries(token.id);
      if (token.id === reads.activeId()) reads.setTagUsageRows(dictionary, saved.tagRegistry);
    }
    return dictionary;
  }

  function tagPreferencesSaved(token: DictionaryInstance, saved: SettingsSaveResponse) {
    // A preference does not change usage. Reuse a completed read for this
    // version only. Pending or failed reads have no counts to publish.
    const rows = token.id === reads.activeId() ? reads.loadedTagUsageRows() : null;
    const dictionary = moduleSaved(token, saved);
    if (dictionary && rows) reads.setTagUsageRows(dictionary, rows);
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
      row.snapshot = { ...row.snapshot, summary, ...(tagRegistry && { tagRegistry }) };
      reads.renderCounts(row.snapshot);
    },
    cacheDetail: reads.entryReads.cacheDetail,
    invalidate,
    resetReads: resetEntries,
  });

  function beginIpaBatch(token: DictionaryInstance) {
    const record = entries.beginChange(token);
    return (result: ApiResponse<"POST /api/dictionaries/:id/entries/batch">) => {
      // A preview or an empty run has no version or counts to publish.
      if ("summary" in result && result.id === token.id) return record(result);
    };
  }

  return {
    list, get, instance, loaded, refresh, adopt, retire, profileSaved,
    entries, beginIpaBatch, moduleSaved, corpusChanged, tagsChanged, tagPreferencesSaved,
  };
}

export type Dictionaries = ReturnType<typeof createDictionaries>;
