import type { DatabaseSync, StatementSync } from "node:sqlite";
import type {
  ApiRequest, ApiResponse, CorpusMove, CorpusText, DictionaryFields, DictionaryIndexRow,
  EntryDetail, EntryPatch, IpaBatch, LanguageDocs, Preferences, RootGroupOverview, RootGroupWindow,
  RootWindowMetric, SearchSummary,
} from "./api-contract.mts";
import type { AnalysisTasks } from "./analysis-query-model.mts";
import type { EntryQuery, EntryQuerySort } from "./entry-query-model.mts";
import type { CoordinateMapping } from "./morphology-draft-model.mts";
import type { EntrySearchValueRecord } from "./entry-search-model.mts";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { apiError } from "./api-error.mts";
import { entryRelations, entrySummaryCounts, type EntryRow } from "./entry-details.mts";
import {
  directDerivedRows, entryRowsByIds, entrySourcesFromDatabase, entrySummariesFromRows, readEntryDetails,
  ENTRY_DETAIL_COLUMNS,
} from "./sqlite-entry-reader.mts";
import { definitionHasContent } from "./definition-model.mts";
import { changedSearchFields, entryFormsChanged, sameStrings } from "./entry-write-plan.mts";
import { createEntryRowWriter } from "./sqlite-entry-writer.mts";
import { parseEntryPatches, parseSourceBinding } from "./dictionary-write-input.mts";
import {
  assertUniqueDictionaryEntityIds, normalizeDictionary, type ConvertedEntry,
  type DictionaryExport, type DictionaryInput, type DictionarySnapshot,
} from "./dictionary-model.mts";
import { DictionaryFiles, SQLITE_FUZZY_MATCH_FUNCTION } from "./dictionary-files.mts";
import { writeTransaction } from "./sqlite-transaction.mts";
export { SQLITE_SCHEMA } from "./sqlite-schema.mts";
import {
  createMorphologyMatcher,
  createMorphologyResolver, type Morphology,
  morphologySearchValueRecords,
  normalizeMorphology,
} from "./morphology-model.mts";
import {
  createEntryMorphologyValidator, type EntryMorphologyValidator,
  morphologyReferenceSummaryKey,
  normalizeMorphologyAssignmentInput,
  normalizeMorphologyInput,
} from "./morphology-validation.mts";
import { planMorphologyWrite } from "./morphology-write-plan.mts";
import {
  arrangeTags,
  effectiveEntryTags,
  tagRegistryWithAmbiguity, type TagRegistryEntry,
} from "./tag-model.mts";
import { planTagRegistryWrite, tagRegistryChangeResponse } from "./tag-registry-update.mts";
import {
  canonicalTags, readTagEntryCounts,
  readTagRegistry, registerTags, rewriteTagDisplaySearchValues, tagEntryCount, tagRegistryRowsWithCounts, writeTagRegistry,
} from "./sqlite-tags.mts";
import { readTagAnalysis } from "./sqlite-tag-analysis.mts";
import { generateIpaFromLemma } from "./ipa-model.mts";
import {
  STATIC_ENTRY_SEARCH_FIELDS, entrySearchValueRecords,
  normalizeEntrySearchSettings,
  rankLemmaCandidates,
  searchSettingsQueryOptions,
} from "./entry-search-model.mts";
import {
  entryQueryWhereClauses, entrySqlQueryLocation, filterAvailable, filteredEntryRows,
  filteredOverviewRows, searchOverviewRows,
} from "./sqlite-entry-filter.mts";
import { entryResultSummaries, entrySearchProjectionMatches, entrySearchSummary } from "./sqlite-entry-search.mts";
import {
  canUseSqlEntryQuery, compareEntryRecordsInSqlOrder, normalizeRepositoryAnalysisQuery,
  normalizeRepositoryEntryFilterFactsRequest, normalizeRepositoryEntryQuery,
  normalizeRootGroupEntriesQuery, normalizeRootGroupQuery, normalizeSourceCandidateQuery,
  overviewTimeZone, querySearchText, sqlOrderClause, type RootQuery, type RootSearch,
} from "./repository-query.mts";
import { buildAnalysisWidgets, planAnalysisQuery } from "./analysis-query-model.mts";
import {
  QuerySessionCache, type QuerySession, type QuerySessionRequest, type SessionQuery,
  createQueryDescriptor,
  queryDescriptorKey,
} from "./query-session-cache.mts";
import { RootTopologyCache, type RootTopology, type TopologyEntry } from "./root-topology-cache.mts";
import { buildEntryOverview } from "./entry-overview-model.mts";
import { encodeResultWindowCursor, resultWindowOffset, type QueryWindowContext } from "./result-window-cursor.mts";
import {
  corpusItemDto, corpusLocation, readCorpusGroups, readCorpusLinks, readCorpusWindow,
  readGroupExpex, requireCorpusItemRow, requireCorpusPosition,
} from "./sqlite-corpus-reader.mts";
import {
  corpusItemWriter, insertCorpusItem, moveCorpusItem, rebuildCorpusSearchText, renameCorpusGroup,
  resolveDefinitionExamples, unlinkDefinitionExample, updateCorpusItem,
} from "./sqlite-corpus-writer.mts";
import { normalizeCorpusItem, type DictionarySettings, type Entry } from "./dictionary-data-model.mts";
import { buildEtymologyGraph } from "./etymology-graph-model.mts";
import {
  chunkArray, dictionaryMetadata, hasTextSql, select, sqlPlaceholders, CORPUS_ITEM_ORDER_SQL, SQL_BATCH_SIZE,
} from "./sqlite-select.mts";
import * as inputs from "./sqlite-analysis-input.mts";

import {
  assignmentPreview, readAssignmentSlots, readMorphology, readMorphologyMatchGroups, type MorphologyMatchGroup,
} from "./sqlite-morphology-reader.mts";
import {
  morphologyModuleBlob, morphologyProjectionEntryChanges, morphologyReferenceChanges,
  removeMorphologyReferences, reorderEntryMorphologySearchProjections, restoreMorphologyReferences, writeMorphologyPlan,
} from "./sqlite-morphology-writer.mts";

type Settings = Partial<DictionarySettings>;
type Metadata = Omit<DictionaryIndexRow, "summary">;
type DictionaryContext = Metadata & { settings: Settings; tagRegistry: TagRegistryEntry[]; entries: [] };
type TemplateContext = DictionaryContext & { morphology: Morphology };
type WithDocs = { docs: Partial<LanguageDocs> };
type ProjectionContext = Pick<DictionaryContext, "settings" | "tagRegistry">;
type FormContext = ProjectionContext & { morphology: Morphology };
type ModuleBlobs = Pick<DictionaryContext, "settings"> & WithDocs & { morphology: Pick<Morphology, "functions"> };
type QueryKind = QuerySessionRequest["kind"];
type WithCursor = { cursorContext: QueryWindowContext };
type EntryWindow = EntryQuery & WithCursor;
type RootWindow = RootQuery & WithCursor;
type RawQuery = Record<string, unknown>;
type EntryTarget = { previous: EntryDetail; position?: never } | { previous?: never; position: number };
type EntryOptions = { requireExisting?: boolean; createOnly?: boolean; sourceBinding?: unknown };
type EditOptions = { settings?: Settings; includeEntries?: boolean };
type TemplateOptions = {
  confirmReferenceRemoval?: unknown;
  confirmedReferences?: unknown;
  coordinateMappings?: readonly CoordinateMapping[];
};
type CorpusQuery = { q?: string; group?: string; offset?: number; limit?: number };
interface RepositoryOptions {
  dataDir: string;
  querySessionCache?: QuerySessionCache;
  querySessionCacheOptions?: ConstructorParameters<typeof QuerySessionCache>[0];
  rootTopologyCache?: RootTopologyCache;
  rootTopologyCacheOptions?: ConstructorParameters<typeof RootTopologyCache>[0];
  queryProcessEpoch?: string;
}

function searchNormalizationSettingsKey(settings: Settings) {
  return JSON.stringify(searchSettingsQueryOptions(settings.search).normalization);
}

// JSON belongs to this module's write contract. Older settings and docs can
// omit fields. Parse exactly the requested modules, or all three for export.
function readModuleBlobs(db: DatabaseSync, ...names: (keyof ModuleBlobs)[]): Partial<ModuleBlobs> {
  const filter = names.length ? `WHERE module IN (${sqlPlaceholders(names)})` : "";
  const rows = select<{ module: keyof ModuleBlobs; valueJson: string }>(db, `
    SELECT module, value_json AS valueJson FROM module_blobs ${filter}
  `).all(...names);
  return Object.fromEntries(rows.map(row => [row.module, JSON.parse(row.valueJson)]));
}

function mergeOtherSettings(existingSettings: Settings, settings: Settings = {}): Settings {
  const { ipa: _ignoredIpa, ...otherSettings } = settings;
  return { ...existingSettings, ...otherSettings, ipa: existingSettings.ipa };
}

// Windows and overview segments use the same expansion counts.
function rootMetrics(groups: QuerySession<"rootGroups">["groups"], start: number, count: number) {
  const metric = { derivedCount: 0, derivedGroupCount: 0, matchedGroupCount: 0, matchedGroupDerivedCount: 0 };
  for (let index = start; index < start + count; index += 1) {
    const group = groups[index];
    metric.derivedCount += group.derivedIds.length;
    if (group.derivedIds.length) metric.derivedGroupCount += 1;
    if (group.matchedDerivedIds.length) {
      metric.matchedGroupCount += 1;
      metric.matchedGroupDerivedCount += group.derivedIds.length;
    }
  }
  return metric;
}

export class SqliteDictionaryRepository extends DictionaryFiles {
  readonly querySessionCache: QuerySessionCache;
  readonly rootTopologyCache: RootTopologyCache;
  readonly queryProcessEpoch: string;
  private readonly entryFilterFactsCache = new Map<string, { generation: number; facts: Map<string, boolean> }>();
  private readonly tagCountCache = new Map<string, { generation: number; counts: Map<string, number> }>();
  private readonly morphologyMatchGroupCache = new Map<string, MorphologyMatchGroup[]>();

  constructor({
    dataDir, querySessionCache, querySessionCacheOptions, rootTopologyCache, rootTopologyCacheOptions, queryProcessEpoch,
  }: RepositoryOptions) {
    super(dataDir);
    this.querySessionCache = querySessionCache || new QuerySessionCache(querySessionCacheOptions);
    this.rootTopologyCache = rootTopologyCache || new RootTopologyCache(rootTopologyCacheOptions);
    this.queryProcessEpoch = String(queryProcessEpoch || crypto.randomUUID());
  }

  async initializeDictionaryDatabase(id: string, metadata: Partial<Metadata> = {}) {
    await this.ensureDataStore();
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO dictionary_meta(id, name, language, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        language = excluded.language,
        description = excluded.description,
        updated_at = excluded.updated_at
    `).run(
      id,
      String(metadata.name || ""),
      String(metadata.language || ""),
      String(metadata.description || ""),
      metadata.createdAt || now,
      metadata.updatedAt || now,
    );
    this.invalidateQuerySessions(id);
    return {
      id,
      path: this.dictionaryPath(id),
    };
  }

  async importDictionarySnapshot(dictionary: DictionaryInput, { overwrite = true } = {}) {
    const normalized = normalizeDictionary(dictionary);
    assertUniqueDictionaryEntityIds(normalized);
    await this.ensureDataStore();
    return this.withIndexLock(async () => {
      const previousIndex = await this.readIndexFile();
      const fileExisted = await this.dictionaryFileExists(normalized.id);
      if (!overwrite && (previousIndex.dictionaryIds.includes(normalized.id) || fileExisted)) {
        throw apiError("Dictionary ID already exists; overwrite confirmation required", 409, "dictionary_id_exists");
      }
      const dictionaryIds = previousIndex.dictionaryIds.includes(normalized.id)
        ? previousIndex.dictionaryIds
        : [...previousIndex.dictionaryIds, normalized.id];
      await this.writeIndexFile({ ...previousIndex, activeDictionaryId: normalized.id, dictionaryIds });
      try {
        const db = this.openDictionaryDatabase(normalized.id);
        this.writeDictionaryToDatabase(db, normalized);
      } catch (error) {
        const errors = [error];
        try {
          await this.writeIndexFile(previousIndex);
        } catch (restoreError) {
          errors.push(restoreError);
        }
        if (!fileExisted) {
          try {
            this.closeDictionary(normalized.id);
            await fs.rm(this.dictionaryPath(normalized.id), { force: true });
          } catch (cleanupError) {
            errors.push(cleanupError);
          }
        }
        if (errors.length > 1) {
          throw new AggregateError(errors, "Dictionary import failed and compensation did not complete");
        }
        throw error;
      }
      this.invalidateDictionaryCaches(normalized.id);
      return normalized;
    });
  }

  async listDictionaries() {
    return (await this.readState()).dictionaries;
  }

  async getDictionaryMeta(id: string) {
    await this.requireDictionary(id);
    return this.dictionaryMetadataFromDatabase(id);
  }

  async getDictionarySnapshot(id: string) {
    await this.requireDictionary(id);
    return this.exportDictionarySnapshot(id);
  }

  // What the app keeps for the active dictionary: everything but the entries,
  // which it reads through the query endpoints.
  async getDictionaryWorkspace(id: string): Promise<ApiResponse<"GET /api/dictionaries/:id">> {
    await this.requireDictionary(id);
    const { entries: _entries, ...workspace } = this.baseDictionarySnapshot(id, ["docs", "morphology"]);
    return {
      ...workspace,
      tagRegistry: tagRegistryWithAmbiguity(workspace.tagRegistry),
      summary: this.dictionarySummaryFromDatabase(this.openDictionaryDatabase(id)),
    };
  }

  dictionaryMetadataFromDatabase(id: string) {
    const db = this.openDictionaryDatabase(id);
    return { ...dictionaryMetadata(db, id), summary: this.dictionarySummaryFromDatabase(db) };
  }

  dictionaryQueryContext(id: string) {
    return this.baseDictionarySnapshot(id, []);
  }

  invalidateQuerySessions(id: string) {
    this.querySessionCache.invalidateDictionary(id);
    this.entryFilterFactsCache.delete(String(id || ""));
    this.tagCountCache.delete(String(id || ""));
    this.morphologyMatchGroupCache.delete(String(id || ""));
  }

  invalidateRootTopology(id: string) {
    this.rootTopologyCache.invalidateDictionary(id);
  }

  invalidateDictionaryCaches(id: string) {
    this.invalidateQuerySessions(id);
    this.invalidateRootTopology(id);
  }

  refreshRootTopologyEntryRecords(id: string, db: DatabaseSync, entryIds: readonly string[]) {
    const uniqueIds = [...new Set(entryIds.filter(Boolean))];
    if (!uniqueIds.length) {
      return false;
    }
    const records: TopologyEntry[] = [];
    chunkArray(uniqueIds).forEach((entryIdChunk) => {
      records.push(...select<TopologyEntry>(db, `
        SELECT id, lemma, sort_key AS sortKey, position,
          created_at AS createdAt, updated_at AS updatedAt
        FROM entries
        WHERE id IN (${sqlPlaceholders(entryIdChunk)})
      `).all(...entryIdChunk));
    });
    return this.rootTopologyCache.updateEntryRecords(id, records);
  }

  querySessionCacheStats() {
    return {
      ...this.querySessionCache.stats(),
      rootTopology: this.rootTopologyCache.stats(),
    };
  }

  querySessionGeneration(id: string) {
    return this.querySessionCache.generation(id);
  }

  analysisFeatureEntryRecords(id: string) {
    return inputs.pronunciationRecords(this.openDictionaryDatabase(id));
  }

  ipaDistributionFeatureInput(id: string) {
    const db = this.openDictionaryDatabase(id);
    return {
      dictionaryEntryCount: select<{ entryCount: number }>(db, "SELECT COUNT(*) AS entryCount FROM entries").get()!.entryCount,
      records: inputs.pronunciationRecords(db),
    };
  }

  morphologyAnalysisFeatureInput(id: string) {
    const db = this.openDictionaryDatabase(id);
    const slots = readAssignmentSlots(db);
    return inputs.morphologyAnalysisInput(db, id, slots);
  }

  qualityInputRecords(id: string) {
    return inputs.qualityInputRecords(this.openDictionaryDatabase(id));
  }

  // The only dictionary data quality rules read besides the records.
  qualityInputSettings(id: string) {
    return { tagRegistry: this.baseDictionarySnapshot(id, []).tagRegistry };
  }

  orderedAnalysisFeatureEntryIds(id: string, candidateIds: Iterable<string>, query: SessionQuery) {
    const db = this.openDictionaryDatabase(id);
    const candidates: ReadonlySet<string> = candidateIds instanceof Set ? candidateIds : new Set(candidateIds);
    if (!candidates.size) {
      return {
        orderedIds: [],
        searchSummary: querySearchText(query)
          ? entrySearchSummary(query, [])
          : null,
      };
    }
    if (querySearchText(query)) {
      return entrySearchProjectionMatches(db, query, { candidates });
    }
    const orderedIds = inputs.orderedIds(db, sqlOrderClause(query.sort)).filter(entryId => candidates.has(entryId));
    return { orderedIds, searchSummary: null };
  }

  analysisFeatureEntrySummaries(id: string, entryIds: readonly string[], query: SessionQuery, dictionary = this.dictionaryQueryContext(id)) {
    const db = this.openDictionaryDatabase(id);
    return entryResultSummaries(db, entryIds, query, dictionary);
  }

  async currentQuerySession<K extends QueryKind>(options: QuerySessionRequest<K>) {
    while (true) {
      const session = await this.querySessionCache.getOrCreate(options);
      if (session.cacheGeneration === this.querySessionCache.generation(options.dictionaryId)) {
        return session;
      }
    }
  }

  prepareQueryCursor(dictionaryId: string, query: EntryQuery): EntryWindow;
  prepareQueryCursor(dictionaryId: string, query: RootQuery): RootWindow;
  prepareQueryCursor(dictionaryId: string, query: EntryQuery | RootQuery) {
    const kind = "page" in query ? "entries" : "rootGroups";
    const cacheGeneration = this.querySessionCache.generation(dictionaryId);
    const descriptor = createQueryDescriptor({ kind, dictionaryId, cacheGeneration, query });
    const descriptorDigest = crypto.createHash("sha256")
      .update(queryDescriptorKey(descriptor))
      .digest("base64url");
    const page = "page" in query ? query.page : query;
    const cursorContext = {
      processEpoch: this.queryProcessEpoch,
      cacheGeneration,
      descriptorDigest,
    };
    page.offset = resultWindowOffset(page, cursorContext);
    return Object.assign(query, { cursorContext });
  }

  encodeQueryCursor(query: WithCursor, offset: number) {
    return encodeResultWindowCursor(query.cursorContext, offset);
  }

  dictionarySummaryFromDatabase(db: DatabaseSync) {
    const row = select<{ entryCount: number; derivedCount: number }>(db, `
      SELECT
        (SELECT COUNT(*) FROM entries) AS entryCount,
        (SELECT COUNT(DISTINCT entry_id) FROM entry_sources) AS derivedCount
    `).get()!;
    return entrySummaryCounts(row);
  }

  async updateMetadata(id: string, metadata: DictionaryFields) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, []);
    const now = new Date().toISOString();
    const normalized = normalizeDictionary({
      ...baseDictionary,
      name: metadata.name,
      language: metadata.language,
      description: metadata.description,
      updatedAt: now,
    });
    db.prepare(`
      UPDATE dictionary_meta
      SET name = ?, language = ?, description = ?, updated_at = ?
      WHERE id = ?
    `).run(normalized.name, normalized.language, normalized.description, now, id);
    this.invalidateQuerySessions(id);
    return {
      id,
      name: normalized.name,
      language: normalized.language,
      description: normalized.description,
      createdAt: baseDictionary.createdAt,
      updatedAt: now,
    };
  }

  async updateSettings(id: string, settings: Settings) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, []);
    const now = new Date().toISOString();
    const normalized = this.normalizeDictionaryForRuntimeSave({
      ...baseDictionary,
      settings: mergeOtherSettings(baseDictionary.settings, settings),
      updatedAt: now,
    });
    const normalizationChanged = searchNormalizationSettingsKey(baseDictionary.settings)
      !== searchNormalizationSettingsKey(normalized.settings);
    writeTransaction(db, () => {
      this.writeModuleBlob(db, "settings", normalized.settings, now);
      if (normalizationChanged) {
        const blob = readModuleBlobs(db, "morphology").morphology;
        this.rebuildNormalizedSearch(db, {
          ...baseDictionary, settings: normalized.settings, morphology: readMorphology(db, blob),
        });
      }
      this.touchDictionary(db, id, now);
    });
    this.invalidateQuerySessions(id);
    return {
      id,
      updatedAt: now,
      settings: normalized.settings,
    };
  }

  async updateIpaSettings(id: string, ipa: unknown, ipaKeyboard?: unknown) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, []);
    const now = new Date().toISOString();
    const normalized = this.normalizeDictionaryForRuntimeSave({
      ...baseDictionary,
      settings: {
        ...(baseDictionary.settings || {}),
        ipa,
        ...(ipaKeyboard === undefined ? {} : { ipaKeyboard }),
      },
      updatedAt: now,
    });
    writeTransaction(db, () => {
      this.writeModuleBlob(db, "settings", normalized.settings, now);
      this.touchDictionary(db, id, now);
    });
    this.invalidateQuerySessions(id);
    return {
      id,
      updatedAt: now,
      settings: normalized.settings,
    };
  }

  async saveDocs(id: string, docs: Partial<LanguageDocs>) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, []);
    const now = new Date().toISOString();
    const normalized = this.normalizeDictionaryForRuntimeSave({
      ...baseDictionary,
      docs,
      updatedAt: now,
    });
    writeTransaction(db, () => {
      this.writeModuleBlob(db, "docs", normalized.docs, now);
      this.touchDictionary(db, id, now);
    });
    this.invalidateQuerySessions(id);
    return {
      id,
      updatedAt: now,
      docs: normalized.docs,
    };
  }

  async saveMorphology(id: string, morphology: unknown, {
    confirmReferenceRemoval = false, confirmedReferences, coordinateMappings = [],
  }: TemplateOptions = {}) {
    await this.requireDictionary(id);
    const confirmedSummaryKey = morphologyReferenceSummaryKey(confirmedReferences);
    if (typeof confirmReferenceRemoval !== "boolean" || (confirmReferenceRemoval
      ? !confirmedSummaryKey
      : confirmedReferences !== undefined)) {
      throw apiError("Invalid morphology reference confirmation", 400, "invalid_morphology_payload", {
        reason: "invalid_reference_confirmation",
      });
    }
    const db = this.openDictionaryDatabase(id);
    const { response, changed } = writeTransaction(db, () => {
      const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
      const next = normalizeMorphologyInput(morphology, { previous: baseDictionary.morphology });
      const plan = planMorphologyWrite(baseDictionary.morphology, next, { coordinateMappings });
      if (!plan.hasStorageChanges) {
        return {
          changed: false,
          response: { id, updatedAt: baseDictionary.updatedAt, morphology: baseDictionary.morphology },
        };
      }
      const references = morphologyReferenceChanges(db, plan.references);
      // A confirmation only covers the summary the user saw; any other removal asks again.
      if (references.details.referenceCount && (!confirmReferenceRemoval
        || morphologyReferenceSummaryKey(references.details) !== confirmedSummaryKey)) {
        throw apiError("Morphology templates are still referenced by entries", 409, "morphology_references_in_use", references.details);
      }
      const timestamp = coordinateMappings.reduce((time, { expectedUpdatedAt }) =>
        Math.max(time, (Date.parse(expectedUpdatedAt) || 0) + 1), Date.now());
      const now = new Date(timestamp).toISOString();
      const projection = morphologyProjectionEntryChanges(db, plan);
      const dictionary = { ...baseDictionary, morphology: next };
      removeMorphologyReferences(db, references);
      if (plan.blobChanged) this.writeModuleBlob(db, "morphology", morphologyModuleBlob(next), now);
      writeMorphologyPlan(db, plan, now);
      restoreMorphologyReferences(db, references).forEach((entryId) => {
        this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, entryId)!, dictionary);
      });
      this.writeEntryMorphologySearchProjections(db, projection.rebuild, dictionary);
      reorderEntryMorphologySearchProjections(db, projection.reorder, next);
      this.touchDictionary(db, id, now);
      return {
        changed: true,
        response: { id, updatedAt: now, morphology: readMorphology(db, morphologyModuleBlob(next)) },
      };
    });
    if (changed) this.invalidateQuerySessions(id);
    return response;
  }

  // Read-only: how saving `assignment` (slots, table IDs and match rules) would change the
  // automatic tables of each automatic-mode entry, compared with the saved template.
  async previewMorphologyAssignment(id: string, assignment: unknown) {
    await this.requireDictionary(id);
    const draft = normalizeMorphologyAssignmentInput(assignment);
    const db = this.openDictionaryDatabase(id);
    const saved = readAssignmentSlots(db);
    const key = String(id);
    let groups = this.morphologyMatchGroupCache.get(key);
    if (!groups) {
      groups = readMorphologyMatchGroups(db);
      this.morphologyMatchGroupCache.set(key, groups);
    }
    return assignmentPreview(db, saved, draft.slots, groups);
  }

  corpusSearchNormalizer(id: string) {
    return searchSettingsQueryOptions(this.baseDictionarySnapshot(id, []).settings.search).normalizeText;
  }

  rebuildNormalizedSearch(db: DatabaseSync, dictionary: FormContext) {
    db.exec("DELETE FROM entry_search_values; DELETE FROM entry_morphology_search_values;");
    this.writeAllEntrySearchProjections(db, dictionary);
    rebuildCorpusSearchText(db, dictionary.settings);
  }

  async queryCorpusItems(id: string, { q = "", group, offset = 0, limit = 100 }: CorpusQuery = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const normalizedQuery = q ? this.corpusSearchNormalizer(id)(q) : "";
    return readCorpusWindow(db, normalizedQuery, group, offset, limit);
  }

  async getCorpusGroups(id: string) {
    await this.requireDictionary(id);
    return readCorpusGroups(this.openDictionaryDatabase(id));
  }

  // Where an item sits in its group, so the list can open that window.
  async getCorpusItem(id: string, itemId: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const row = requireCorpusItemRow(db, itemId);
    return { item: corpusItemDto(row), location: corpusLocation(db, row) };
  }

  async getCorpusItemLinks(id: string, itemId: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    requireCorpusPosition(db, itemId);
    return { links: readCorpusLinks(db, itemId) };
  }

  async createCorpusItem(id: string, item: Partial<CorpusText> = {}, { afterItemId = "" } = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    const nextItem = normalizeCorpusItem({ ...item, id: "", createdAt: now, updatedAt: now });
    writeTransaction(db, () => {
      insertCorpusItem(db, nextItem, afterItemId, this.corpusSearchNormalizer(id));
      this.touchDictionary(db, id, now);
    });
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, item: corpusItemDto(requireCorpusItemRow(db, nextItem.id)) };
  }

  async saveCorpusItem(id: string, itemId: string, item: Partial<CorpusText> = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const existing = requireCorpusItemRow(db, itemId);
    const now = new Date().toISOString();
    const nextItem = normalizeCorpusItem({ ...item, id: itemId, createdAt: existing.createdAt, updatedAt: now });
    writeTransaction(db, () => {
      updateCorpusItem(db, existing, nextItem, this.corpusSearchNormalizer(id));
      this.touchDictionary(db, id, now);
    });
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, item: corpusItemDto(requireCorpusItemRow(db, itemId)) };
  }

  async moveCorpusItem(id: string, itemId: string, move: CorpusMove) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    const location = writeTransaction(db, () => {
      const location = moveCorpusItem(db, itemId, move);
      this.touchDictionary(db, id, now);
      return location;
    });
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, location };
  }

  async renameCorpusGroup(id: string, change: ApiRequest<"POST /api/dictionaries/:id/corpus/groups/rename">["body"]) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    const result = writeTransaction(db, () => {
      const renamed = renameCorpusGroup(db, change, now, () => this.corpusSearchNormalizer(id));
      this.touchDictionary(db, id, now);
      return renamed;
    });
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, ...result };
  }

  async corpusGroupExpex(id: string, group: string) {
    await this.requireDictionary(id);
    return readGroupExpex(this.openDictionaryDatabase(id), group);
  }

  // The definition stays even if it just lost its only content. Its context
  // no longer contributes any automatic tables, so the active forms can change.
  refreshUnlinkedEntries(db: DatabaseSync, id: string, entryIds: string[], now: string) {
    if (!entryIds.length) return;
    const touch = db.prepare("UPDATE entries SET updated_at = ? WHERE id = ?");
    const dictionary = this.baseDictionarySnapshot(id, []);
    let replaceForms: ((entry: EntryDetail) => void) | undefined;
    for (const entryId of entryIds) {
      touch.run(now, entryId);
      const entry = this.getEntryFromDatabase(db, entryId)!;
      this.writeEntrySearchProjection(db, entry, dictionary);
      if (entry.morphologyMode === "auto" && entry.definitions.some(row => !definitionHasContent(row))) {
        if (!replaceForms) {
          const blob = readModuleBlobs(db, "morphology").morphology;
          replaceForms = this.morphologySearchRewriter(db, {
            ...dictionary, morphology: readMorphology(db, blob),
          });
        }
        replaceForms(entry);
      }
    }
  }

  // A linked item is only deleted with `unlink`, which removes the links from
  // the definitions first; the foreign key keeps links from dangling.
  async deleteCorpusItem(id: string, itemId: string, { unlink = false } = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    requireCorpusPosition(db, itemId);
    const links = readCorpusLinks(db, itemId);
    if (links.length && !unlink) {
      throw apiError("Corpus item is linked from definitions", 409, "corpus_item_linked", { links });
    }
    const now = new Date().toISOString();
    const entryIds = [...new Set(links.map((link) => link.entryId))];
    writeTransaction(db, () => {
      db.prepare("DELETE FROM definition_examples WHERE item_id = ?").run(itemId);
      this.refreshUnlinkedEntries(db, id, entryIds, now);
      db.prepare("DELETE FROM corpus_items WHERE id = ?").run(itemId);
      this.touchDictionary(db, id, now);
    });
    this.invalidateQuerySessions(id);
    if (entryIds.length) {
      this.refreshRootTopologyEntryRecords(id, db, entryIds);
    }
    return { id, updatedAt: now, entryIds };
  }

  // Removes one definition's link; the definition and the item stay. The entry
  // changes like on an entry save: its updatedAt and search values.
  async unlinkCorpusItem(id: string, itemId: string, definitionId: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    const entryId = writeTransaction(db, () => {
      const entryId = unlinkDefinitionExample(db, itemId, definitionId);
      this.refreshUnlinkedEntries(db, id, [entryId], now);
      this.touchDictionary(db, id, now);
      return entryId;
    });
    this.invalidateQuerySessions(id);
    this.refreshRootTopologyEntryRecords(id, db, [entryId]);
    return { id, updatedAt: now, entryId, links: readCorpusLinks(db, itemId) };
  }

  // Every item, for the corpus quality rules.
  corpusQualityInput(id: string) {
    return inputs.corpusQualityInput(this.openDictionaryDatabase(id));
  }

  async createDictionary(dictionary: DictionaryInput) {
    return this.importDictionarySnapshot({
      ...dictionary,
      id: reserveDictionaryId(dictionary.id),
    }, { overwrite: false });
  }

  async importDictionary(dictionary: DictionaryInput, { overwrite = false, regenerateId = false } = {}) {
    return this.importDictionarySnapshot({
      ...dictionary,
      id: reserveDictionaryId(regenerateId ? "" : dictionary.id),
    }, { overwrite: !regenerateId && overwrite });
  }

  async exportDictionary(id?: string | null) {
    const index = await this.readIndex();
    const dictionaryId = id || index.activeDictionaryId;
    if (!dictionaryId || !index.dictionaryIds.includes(dictionaryId)) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    return this.exportDictionarySnapshot(dictionaryId);
  }

  entriesFromRows(db: DatabaseSync, rows: readonly EntryRow[]) {
    return readEntryDetails(db, rows);
  }

  entryFromRow(db: DatabaseSync, row: EntryRow | undefined) {
    return row ? this.entriesFromRows(db, [row])[0] : null;
  }

  queryEntriesSql(id: string, query: EntryWindow, dictionary: DictionaryContext, options: { total?: number } = {}) {
    const db = this.openDictionaryDatabase(id);
    const { rows, total } = filteredEntryRows(db, dictionary.tagRegistry, query, options.total);
    const page = entrySummariesFromRows(db, rows, dictionary);
    const nextOffset = query.page.offset + page.length;
    const hasMore = nextOffset < total;
    return {
      items: page,
      searchSummary: null,
      pageInfo: {
        nextCursor: hasMore ? this.encodeQueryCursor(query, nextOffset) : "",
        windowCursor: this.encodeQueryCursor(query, 0),
        hasMore,
        total,
      },
    };
  }

  buildEntrySearchQuerySession(id: string, query: EntryQuery, dictionary: DictionaryContext) {
    const db = this.openDictionaryDatabase(id);
    const structural = entryQueryWhereClauses(dictionary.tagRegistry, query.filter);
    const matches = entrySearchProjectionMatches(db, query, { structural });
    const orderedIds = matches.orderedIds;
    return {
      orderedIds,
      entryIndexById: new Map(orderedIds.map((entryId, index) => [entryId, index])),
      searchSummary: matches.searchSummary,
    };
  }

  entrySearchQuerySession(id: string, query: EntryQuery, dictionary: DictionaryContext) {
    return this.currentQuerySession({
      kind: "entries",
      dictionaryId: id,
      dictionaryUpdatedAt: dictionary.updatedAt,
      query,
      build: () => this.buildEntrySearchQuerySession(id, query, dictionary),
    });
  }

  async queryEntriesSearchSession(id: string, query: EntryWindow, dictionary: DictionaryContext) {
    const db = this.openDictionaryDatabase(id);
    const session = await this.entrySearchQuerySession(id, query, dictionary);
    const pageIds = session.orderedIds.slice(query.page.offset, query.page.offset + query.page.limit);
    const items = entryResultSummaries(db, pageIds, query, dictionary);
    const nextOffset = query.page.offset + items.length;
    const hasMore = nextOffset < session.orderedIds.length;
    return {
      items,
      searchSummary: session.searchSummary,
      pageInfo: {
        nextCursor: hasMore ? this.encodeQueryCursor(query, nextOffset) : "",
        windowCursor: this.encodeQueryCursor(query, 0),
        hasMore,
        total: session.orderedIds.length,
      },
    };
  }

  // The entry query with its search text normalized by the dictionary's rules.
  dictionaryEntryQuery(query: unknown, dictionary: DictionaryContext) {
    const normalizedQuery = normalizeRepositoryEntryQuery(query);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings.search);
    normalizedQuery.search.text = searchRuntime.normalizeText(normalizedQuery.search.text);
    return normalizedQuery;
  }

  async queryEntries(id: string, query: RawQuery = {}) {
    await this.requireDictionary(id);
    const dictionary = this.dictionaryQueryContext(id);
    const normalizedQuery = this.prepareQueryCursor(id, this.dictionaryEntryQuery(query, dictionary));
    if (canUseSqlEntryQuery(normalizedQuery)) {
      return this.queryEntriesSql(id, normalizedQuery, dictionary);
    }
    return this.queryEntriesSearchSession(id, normalizedQuery, dictionary);
  }

  // Segments of the whole result set for the list navigator. Takes the same
  // query as queryEntries (cursor and paging are irrelevant) plus `tz`, the
  // viewer's IANA time zone for date segments.
  async getEntryQueryOverview(id: string, query: RawQuery = {}) {
    await this.requireDictionary(id);
    const { tz, ...entryQuery } = query;
    const timeZone = overviewTimeZone(tz);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const normalizedQuery = this.dictionaryEntryQuery(entryQuery, dictionary);
    const sort = normalizedQuery.sort;
    const rows = canUseSqlEntryQuery(normalizedQuery)
      ? filteredOverviewRows(db, dictionary.tagRegistry, normalizedQuery)
      : searchOverviewRows(db, sort, (await this.entrySearchQuerySession(id, normalizedQuery, dictionary)).orderedIds);
    return buildEntryOverview(rows, { sort, timeZone });
  }

  async getEntryFilterFacts(id: string, source: unknown = {}) {
    const request = normalizeRepositoryEntryFilterFactsRequest(source);
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const generation = this.querySessionCache.generation(id);
    const normalizedId = String(id || "");
    const existingCache = this.entryFilterFactsCache.get(normalizedId);
    const factsCache = existingCache?.generation === generation
      ? existingCache.facts
      : new Map<string, boolean>();
    if (factsCache !== existingCache?.facts) {
      this.entryFilterFactsCache.set(normalizedId, { generation, facts: factsCache });
    }
    const factEntries: [string, { available: boolean }][] = [];

    request.filters.forEach((item) => {
      const identity = JSON.stringify(item.filter);
      let available = factsCache.get(identity);
      if (available === undefined) {
        available = filterAvailable(db, dictionary.tagRegistry, item.filter);
        factsCache.set(identity, available);
        if (factsCache.size > 128) {
          factsCache.delete(factsCache.keys().next().value!);
        }
      }
      factEntries.push([item.id, { available }]);
    });

    return {
      dictionaryId: id,
      generation,
      facts: Object.fromEntries(factEntries),
    };
  }

  emptyEntryLocationResult(query: EntryWindow, entryId: string, total: number, reason: string, searchSummary: SearchSummary | null) {
    return {
      location: {
        found: false as const,
        reason,
        entryId,
      },
      items: [],
      searchSummary,
      pageInfo: {
        nextCursor: "",
        windowCursor: this.encodeQueryCursor(query, 0),
        hasMore: false,
        total,
      },
    };
  }

  async locateEntryQueryWindow(id: string, entryId: string, query: RawQuery = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    if (!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(entryId)) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const parsed = normalizeRepositoryEntryQuery({
      ...query,
      cursor: "",
      windowOffset: "",
    });
    const dictionary = this.dictionaryQueryContext(id);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings.search);
    parsed.search.text = searchRuntime.normalizeText(parsed.search.text);
    const normalizedQuery = this.prepareQueryCursor(id, parsed);

    let resultIndex = -1;
    let total = 0;
    let pageResult = null;
    let searchSummary = null;
    if (canUseSqlEntryQuery(normalizedQuery)) {
      const location = entrySqlQueryLocation(db, dictionary.tagRegistry, normalizedQuery, entryId);
      resultIndex = location.resultIndex;
      total = location.total;
      if (resultIndex >= 0) {
        normalizedQuery.page.offset = Math.floor(resultIndex / normalizedQuery.page.limit) * normalizedQuery.page.limit;
        pageResult = this.queryEntriesSql(id, normalizedQuery, dictionary, { total });
      }
    } else {
      const session = await this.entrySearchQuerySession(id, normalizedQuery, dictionary);
      resultIndex = session.entryIndexById.get(entryId) ?? -1;
      total = session.orderedIds.length;
      searchSummary = session.searchSummary;
      if (resultIndex >= 0) {
        normalizedQuery.page.offset = Math.floor(resultIndex / normalizedQuery.page.limit) * normalizedQuery.page.limit;
        pageResult = await this.queryEntriesSearchSession(id, normalizedQuery, dictionary);
      }
    }

    if (resultIndex < 0 || !pageResult) {
      return this.emptyEntryLocationResult(
        normalizedQuery,
        entryId,
        total,
        "not_in_results",
        searchSummary,
      );
    }
    return {
      location: {
        found: true as const,
        entryId,
        resultIndex,
        windowIndex: Math.floor(resultIndex / normalizedQuery.page.limit),
        windowOffset: normalizedQuery.page.offset,
      },
      ...pageResult,
    };
  }

  // Rows in rank order, the shape imports and exports use.
  // Colors and display labels always come from the current registry.
  // Only the number of entries using each tag belongs in the usage cache.
  tagCounts(db: DatabaseSync, id: string, completeSets?: AnalysisTasks["tagSetStats"]["rows"]) {
    const generation = this.querySessionCache.generation(id);
    const cached = this.tagCountCache.get(id);
    if (cached?.generation === generation) return cached.counts;
    const counts = readTagEntryCounts(db, completeSets);
    this.tagCountCache.set(id, { generation, counts });
    return counts;
  }

  async getTagRegistry(id: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    return {
      id,
      generation: this.querySessionCache.generation(id),
      tags: tagRegistryRowsWithCounts(dictionary.tagRegistry, this.tagCounts(db, id)),
    };
  }

  // The change and the response are computed in lib/tag-registry-update.mts; this writes it.
  async changeTagRegistry(id: string, body: unknown) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const now = new Date().toISOString();
    const write = planTagRegistryWrite(
      dictionary.tagRegistry,
      body,
      (tag) => tagEntryCount(db, tag),
    );
    writeTransaction(db, () => {
      writeTagRegistry(db, write.registry);
      if (write.relabeled) {
        rewriteTagDisplaySearchValues(db, dictionary, write.relabeled.tag, write.relabeled.displayLabel);
      }
      this.touchDictionary(db, id, now);
    });
    if (write.invalidatesQueries) {
      this.invalidateQuerySessions(id);
    }
    return tagRegistryChangeResponse(
      id,
      now,
      tagRegistryRowsWithCounts(write.registry, this.tagCounts(db, id)),
    );
  }

  analysisRootFamiliesFromTopology(id: string, db: DatabaseSync) {
    const topology = this.currentRootTopology(id, db);
    const families = topology.groups
      .filter((group) => group.derivedIds.length > 0)
      .sort((left, right) => (
        right.derivedIds.length - left.derivedIds.length
        || compareEntryRecordsInSqlOrder(
          topology.entriesById.get(left.rootId)!,
          topology.entriesById.get(right.rootId)!,
          "lemmaAsc",
        )
      ));
    return {
      familyCount: families.length,
      rows: families.map((group) => ({
        rootId: group.rootId,
        lemma: topology.entriesById.get(group.rootId)!.lemma,
        derivedEntryCount: group.derivedIds.length,
      })),
    };
  }

  async queryAnalysis(id: string, source: unknown = {}) {
    const query = normalizeRepositoryAnalysisQuery(source);
    await this.requireDictionary(id);
    const startedAt = Date.now();
    const db = this.openDictionaryDatabase(id);
    const plan = planAnalysisQuery(query);
    const dictionary = plan.tasks.some((task) => (
      task === "partStats" || task === "partSetStats" || task === "tagStats" || task === "tagSetStats"
    ))
      ? this.dictionaryQueryContext(id)
      : null;
    const taskResults: Partial<AnalysisTasks> = dictionary
      ? readTagAnalysis(db, plan.tasks, dictionary.tagRegistry, sets => this.tagCounts(db, id, sets))
      : {};
    plan.tasks.forEach((task) => {
      if (task === "entryStats") {
        taskResults.entryStats = inputs.entryStats(db);
      } else if (task === "orthographyStats") {
        taskResults.orthographyStats = inputs.orthographyStats(db);
      } else if (task === "activityStats") {
        taskResults.activityStats = inputs.activityStats(db, plan.activityLimit);
      } else if (task === "rootTopology") {
        taskResults.rootTopology = this.analysisRootFamiliesFromTopology(id, db);
      }
    });
    const generation = this.querySessionCache.generation(id);
    const cacheKey = crypto.createHash("sha256").update(JSON.stringify({
      version: 1,
      dictionaryId: id,
      generation,
      query,
    })).digest("base64url");
    return {
      dictionaryId: id,
      generation,
      cacheKey,
      widgets: buildAnalysisWidgets(query, taskResults),
      diagnostics: {
        computedTasks: plan.tasks,
        elapsedMs: Date.now() - startedAt,
      },
    };
  }

  rootTopologyFromDatabase(db: DatabaseSync): RootTopology {
    const entries = select<TopologyEntry>(db, `
      SELECT id, lemma, sort_key AS sortKey, position,
        created_at AS createdAt, updated_at AS updatedAt
      FROM entries
      ORDER BY sort_key ASC, lemma ASC, id ASC
    `).all();
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    const sourceIds = new Map<string, string[]>();
    select<{ entryId: string; targetEntryId: string }>(db, `
      SELECT entry_id AS entryId, target_entry_id AS targetEntryId
      FROM entry_sources
      WHERE target_entry_id IS NOT NULL
    `).all().forEach((row) => {
      if (!sourceIds.has(row.entryId)) {
        sourceIds.set(row.entryId, []);
      }
      sourceIds.get(row.entryId)!.push(row.targetEntryId);
    });
    const graph = buildEtymologyGraph({ entryIds: entries.map((entry) => entry.id), sourceIds });

    // Unordered: rootTopologyGroupsForSort() orders groups and their members.
    const groupRecords = [...graph.derivedIdsByRootId].map(([rootId, derivedIds]) => ({
      rootId,
      derivedIds: [...derivedIds],
    }));

    return {
      entriesById,
      groups: groupRecords,
      groupsByRootId: new Map(groupRecords.map((group) => [group.rootId, group])),
      rootIdsByEntryId: graph.rootIdsByEntryId,
      groupsBySort: new Map(),
    };
  }

  currentRootTopology(id: string, db = this.openDictionaryDatabase(id)) {
    return this.rootTopologyCache.getOrCreate({
      dictionaryId: id,
      build: () => this.rootTopologyFromDatabase(db),
    });
  }

  rootTopologyGroupsForSort(topology: RootTopology, sort: EntryQuerySort = "lemmaAsc") {
    const cached = topology.groupsBySort.get(sort);
    if (cached) {
      return cached;
    }
    const compareIds = (leftId: string, rightId: string) => compareEntryRecordsInSqlOrder(
      topology.entriesById.get(leftId)!,
      topology.entriesById.get(rightId)!,
      sort,
    );
    const groups = topology.groups
      .map((group) => ({
        rootId: group.rootId,
        derivedIds: [...group.derivedIds].sort(compareIds),
      }))
      .sort((left, right) => compareIds(left.rootId, right.rootId));
    topology.groupsBySort.set(sort, groups);
    return groups;
  }

  rootGroupSessionRecordsFromTopology(db: DatabaseSync, topology: RootTopology, query: RootSearch) {
    const groups = this.rootTopologyGroupsForSort(topology, query.sort);
    if (!query.q) {
      return {
        groups: groups.map((group) => ({
          rootId: group.rootId,
          derivedIds: group.derivedIds,
          matchedDerivedIds: group.derivedIds,
          rootMatches: true,
        })),
        searchSummary: null,
      };
    }
    const matches = entrySearchProjectionMatches(db, query, { ordered: false });
    const matchedIds = new Set(matches.orderedIds);
    return {
      groups: groups.map((group) => {
        const rootMatches = matchedIds.has(group.rootId);
        const matchedDerivedIds = group.derivedIds.filter((entryId) => matchedIds.has(entryId));
        return {
          rootId: group.rootId,
          derivedIds: rootMatches ? group.derivedIds : matchedDerivedIds,
          matchedDerivedIds,
          rootMatches,
        };
      }).filter((group) => group.rootMatches || group.matchedDerivedIds.length),
      searchSummary: matches.searchSummary,
    };
  }

  serializeRootGroupSessionPage(
    id: string, query: RootWindow, dictionary: DictionaryContext,
    session: QuerySession<"rootGroups">, options: { includeWindowMetrics?: boolean } = {},
  ): RootGroupWindow {
    const db = this.openDictionaryDatabase(id);
    const page = session.groups.slice(query.offset, query.offset + query.limit);
    const entryIds = page.map((group) => group.rootId).filter(Boolean);
    const rows = entryRowsByIds(db, entryIds);
    const entries = entrySummariesFromRows(db, rows, dictionary);
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    const nextOffset = query.offset + page.length;
    const hasMore = nextOffset < session.groups.length;
    const windowMetrics: RootWindowMetric[] = [];
    if (query.offset === 0 || options.includeWindowMetrics) {
      for (let offset = 0; offset < session.groups.length; offset += query.limit) {
        // The list estimates an unloaded window from these: which groups it
        // will show expanded depends on its expansion mode and on the search.
        const groupCount = Math.min(query.limit, session.groups.length - offset);
        windowMetrics.push({ groupCount, ...rootMetrics(session.groups, offset, groupCount) });
      }
    }
    return {
      items: page.flatMap(group => {
        const root = entriesById.get(group.rootId);
        return root ? [{
          root,
          derivedCount: group.derivedIds.length,
          matchedDerivedCount: group.matchedDerivedIds.length,
          rootMatches: group.rootMatches,
        }] : [];
      }),
      searchSummary: session.searchSummary,
      pageInfo: {
        nextCursor: hasMore ? this.encodeQueryCursor(query, nextOffset) : "",
        windowCursor: this.encodeQueryCursor(query, 0),
        hasMore,
        total: session.groups.length,
        windowMetrics,
      },
    };
  }

  serializeRootGroupEntries(id: string, rootId: string, dictionary: DictionaryContext, session: QuerySession<"rootGroups">) {
    const groupIndex = session.groupIndexByRootId.get(rootId);
    const group = groupIndex === undefined ? null : session.groups[groupIndex];
    if (!group) {
      throw apiError("Root group not found", 404, "root_group_not_found");
    }
    const db = this.openDictionaryDatabase(id);
    const rows = entryRowsByIds(db, group.derivedIds);
    const entries = entrySummariesFromRows(db, rows, dictionary);
    const matchedIds = new Set(group.matchedDerivedIds);
    return {
      items: entries.map((entry) => ({
        ...entry,
        rootGroupMatch: matchedIds.has(entry.id),
      })),
    };
  }

  async rootGroupQuerySession(id: string, query: RootSearch, dictionary: DictionaryContext) {
    const db = this.openDictionaryDatabase(id);
    return this.currentQuerySession({
      kind: "rootGroups",
      dictionaryId: id,
      dictionaryUpdatedAt: dictionary.updatedAt,
      query,
      build: () => {
        const result = this.rootGroupSessionRecordsFromTopology(
          db,
          this.currentRootTopology(id, db),
          query,
        );
        return {
          groups: result.groups,
          groupIndexByRootId: new Map(result.groups.map((group, index) => [group.rootId, index])),
          searchSummary: result.searchSummary,
        };
      },
    });
  }

  async querySourceCandidates(id: string, body: unknown) {
    await this.requireDictionary(id);
    const query = normalizeSourceCandidateQuery(body);
    const db = this.openDictionaryDatabase(id);
    if (query.ownerEntryId && !db.prepare("SELECT 1 FROM entries WHERE id = ?").get(query.ownerEntryId)) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const dictionary = this.dictionaryQueryContext(id);
    const normalizedQuery = searchSettingsQueryOptions(dictionary.settings.search).normalizeText(query.q);
    if (!normalizedQuery) {
      return { items: [], total: 0, limit: query.limit };
    }
    const fuzzy = normalizeEntrySearchSettings(dictionary.settings.search).etymologyAutocomplete.fuzzy;
    const excludedIds = [...new Set([query.ownerEntryId, ...query.excludeEntryIds].filter(Boolean))];
    // Same projection, normalizer and matcher as the strict/fuzzy lemma search in /entries.
    const matches = select<{ entryId: string; lemma: string; normalizedLemma: string }>(db, `
      SELECT entry_id AS entryId, raw_value AS lemma, normalized_value AS normalizedLemma
      FROM entry_search_values
      WHERE field = 'lemma'
        AND entry_id NOT IN (SELECT value FROM json_each(?))
        AND ${fuzzy ? `${SQLITE_FUZZY_MATCH_FUNCTION}(normalized_value, ?) = 1` : "instr(normalized_value, ?) > 0"}
    `).all(JSON.stringify(excludedIds), normalizedQuery);
    const ranked = rankLemmaCandidates(matches, normalizedQuery, { fuzzy });
    const pageIds = ranked.slice(0, query.limit).map((candidate) => candidate.entryId);
    return {
      items: entrySummariesFromRows(db, entryRowsByIds(db, pageIds), dictionary),
      total: ranked.length,
      limit: query.limit,
    };
  }

  async getEntryRelations(id: string, entryId: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    if (!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(entryId)) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const sources = entrySourcesFromDatabase(db, entryId);
    // Keep source positions (including repeated text), but read each bound
    // target once. Both sides of the network use the same summaries as lists.
    const targets = new Set(sources.map(source => source.targetEntryId).filter(id => id !== null));
    const matched = entryRowsByIds(db, [...targets]);
    const derived = directDerivedRows(db, entryId);
    return entryRelations(entryId, sources,
      entrySummariesFromRows(db, matched, dictionary),
      entrySummariesFromRows(db, derived, dictionary));
  }

  rootQueryContext<Q extends RootSearch>(id: string, query: Q) {
    const dictionary = this.dictionaryQueryContext(id);
    const runtime = searchSettingsQueryOptions(dictionary.settings.search);
    return { dictionary, normalizedQuery: { ...query, q: runtime.normalizeText(query.q) } };
  }

  async queryRootGroups(id: string, query: RawQuery = {}) {
    await this.requireDictionary(id);
    const { normalizedQuery: parsed, dictionary: dictionaryContext } = this.rootQueryContext(id, normalizeRootGroupQuery(query));
    const normalizedQuery = this.prepareQueryCursor(id, parsed);
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionaryContext);
    return this.serializeRootGroupSessionPage(id, normalizedQuery, dictionaryContext, session);
  }

  // Segments of the whole root group list for the list navigator: the groups
  // cut by their roots' sort keys, each with its window-metric totals so the
  // list can place a segment under any expansion state. Takes the same query as
  // queryRootGroups (cursor and paging are irrelevant) plus `tz`.
  async getRootGroupQueryOverview(id: string, query: RawQuery = {}): Promise<RootGroupOverview> {
    await this.requireDictionary(id);
    const { tz, ...groupQuery } = query;
    const timeZone = overviewTimeZone(tz);
    const { normalizedQuery, dictionary: dictionaryContext } = this.rootQueryContext(id, normalizeRootGroupEntriesQuery(groupQuery));
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionaryContext);
    const db = this.openDictionaryDatabase(id);
    const { sort } = normalizedQuery;
    const keys = searchOverviewRows(db, sort, session.groups.map(group => group.rootId));
    const overview = buildEntryOverview(keys, { sort, timeZone });
    return {
      ...overview,
      buckets: overview.buckets.map(bucket => ({
        ...bucket, ...rootMetrics(session.groups, bucket.start, bucket.count),
      })),
    };
  }

  async queryRootGroupEntries(id: string, rootId: string, query: RawQuery = {}) {
    await this.requireDictionary(id);
    const { normalizedQuery, dictionary: dictionaryContext } = this.rootQueryContext(id, normalizeRootGroupEntriesQuery(query));
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionaryContext);
    return this.serializeRootGroupEntries(id, rootId, dictionaryContext, session);
  }

  emptyRootGroupLocationResult(query: RootWindow, entryId: string, total: number, reason: string, searchSummary: SearchSummary | null) {
    return {
      location: {
        found: false as const,
        reason,
        entryId,
      },
      items: [],
      searchSummary,
      pageInfo: {
        nextCursor: "",
        windowCursor: this.encodeQueryCursor(query, 0),
        hasMore: false,
        total,
        windowMetrics: [],
      },
    };
  }

  async locateRootGroupQueryWindow(id: string, entryId: string, query: RawQuery = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    if (!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(entryId)) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const preferredRootId = String(query.preferredRootId || "").trim();
    // Without it, the first candidate group in the result wins.
    const rawNearGroupIndex = String(query.nearGroupIndex ?? "").trim();
    const nearGroupIndex = rawNearGroupIndex ? Number(rawNearGroupIndex) : 0;
    if (!Number.isSafeInteger(nearGroupIndex) || nearGroupIndex < 0) {
      throw apiError("Invalid near group index", 400, "invalid_near_group_index");
    }
    const { normalizedQuery: parsed, dictionary } = this.rootQueryContext(id, normalizeRootGroupQuery({
      ...query,
      cursor: "",
      windowOffset: "",
    }));
    const normalizedQuery = this.prepareQueryCursor(id, parsed);
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionary);
    const topology = this.currentRootTopology(id, db);
    const candidateRootIds = topology.rootIdsByEntryId.get(entryId) || [];
    if (preferredRootId && !candidateRootIds.includes(preferredRootId)) {
      throw apiError("Preferred root is not a root of the target entry", 400, "invalid_root_context");
    }

    const rootIds = preferredRootId ? [preferredRootId] : candidateRootIds;
    const candidates = rootIds.flatMap(rootId => {
      const groupIndex = session.groupIndexByRootId.get(rootId);
      if (groupIndex === undefined) return [];
      const group = session.groups[groupIndex];
      return rootId === entryId || group.derivedIds.includes(entryId) ? [{ rootId, groupIndex }] : [];
    }).sort((left, right) => (
      Math.abs(left.groupIndex - nearGroupIndex) - Math.abs(right.groupIndex - nearGroupIndex)
      || left.groupIndex - right.groupIndex
    ));
    const target = candidates[0] || null;
    if (!target) {
      return this.emptyRootGroupLocationResult(
        normalizedQuery,
        entryId,
        session.groups.length,
        preferredRootId ? "root_context_not_in_results" : "not_in_results",
        session.searchSummary,
      );
    }

    normalizedQuery.offset = Math.floor(target.groupIndex / normalizedQuery.limit) * normalizedQuery.limit;
    const pageResult = this.serializeRootGroupSessionPage(
      id,
      normalizedQuery,
      dictionary,
      session,
      { includeWindowMetrics: true },
    );
    return {
      location: {
        found: true as const,
        entryId,
        rootId: target.rootId,
        groupIndex: target.groupIndex,
        windowIndex: Math.floor(target.groupIndex / normalizedQuery.limit),
        windowOffset: normalizedQuery.offset,
      },
      ...pageResult,
    };
  }

  async getEntry(id: string, entryId: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    return this.getEntryFromDatabase(db, entryId);
  }

  getEntryFromDatabase(db: DatabaseSync, entryId: string) {
    const row = select<EntryRow>(db, `SELECT ${ENTRY_DETAIL_COLUMNS} FROM entries e WHERE e.id = ?`).get(entryId);
    return this.entryFromRow(db, row);
  }

  async saveEntry(id: string, entry: ConvertedEntry, options: EntryOptions = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
    const now = new Date().toISOString();
    const savedEntry = this.normalizeEntryForSave(baseDictionary, entry);
    const existingRow = select<EntryRow>(db, `SELECT ${ENTRY_DETAIL_COLUMNS} FROM entries e WHERE e.id = ?`).get(savedEntry.id);
    const previous = this.entryFromRow(db, existingRow);
    const nextEntry = {
      ...savedEntry,
      createdAt: previous ? previous.createdAt : savedEntry.createdAt,
      updatedAt: now,
    };
    if (options.createOnly && existingRow) {
      throw apiError("Entry ID already exists", 409, "duplicate_entity_ids_scoped", {
        duplicates: [{ id: nextEntry.id, types: ["entry"] }],
      });
    }
    if (options.requireExisting && !existingRow) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const topologyChanged = !previous || !sameStrings(
      previous.etymology.sources.map(source => source.entryId), nextEntry.etymology.sources.map(source => source.entryId),
    );
    const target = previous ? { previous } : {
      position: select<{ position: number }>(db, "SELECT COALESCE(MAX(position) + 1, 0) AS position FROM entries").get()!.position,
    };

    const { registeredTagCount, ownerId } = writeTransaction(db, () => {
      resolveDefinitionExamples(db, nextEntry, now, baseDictionary.settings);
      const write = this.entryChangeWriter(db, baseDictionary);
      const { registered } = write(nextEntry, target);
      let ownerId: string | undefined;
      if (options.sourceBinding) {
        const binding = parseSourceBinding(options.sourceBinding, options.createOnly === true);
        const owner = this.getEntryFromDatabase(db, binding.ownerEntryId);
        const sources = owner?.etymology?.sources || [];
        const source = sources[binding.sourcePosition];
        if (!owner || owner.id === nextEntry.id || owner.updatedAt !== binding.expectedUpdatedAt
          || sources.length !== binding.expectedSources.length
          || sources.some((item, index) => item.entryId !== binding.expectedSources[index].entryId || item.text !== binding.expectedSources[index].text)
          || !source || source.entryId || !source.text) {
          throw apiError("Source changed before binding", 409, "source_binding_conflict");
        }
        const remaining = sources.filter((_, index) => index !== binding.sourcePosition);
        const updatedOwner = this.normalizeEntryForSave(baseDictionary, {
          ...owner,
          updatedAt: now,
          etymology: { ...owner.etymology, sources: [
            ...remaining.filter((item) => item.entryId),
            { entryId: nextEntry.id, text: nextEntry.lemma || nextEntry.id },
            ...remaining.filter((item) => !item.entryId),
          ] },
        });
        write(updatedOwner, { previous: owner });
        ownerId = owner.id;
      }
      this.touchDictionary(db, id, now);
      return { registeredTagCount: registered, ownerId };
    });
    this.invalidateQuerySessions(id);
    if (topologyChanged) {
      this.invalidateRootTopology(id);
    } else {
      this.refreshRootTopologyEntryRecords(id, db, [nextEntry.id]);
    }
    return {
      id,
      updatedAt: now,
      entry: this.getEntryFromDatabase(db, nextEntry.id)!,
      ...(ownerId ? { ownerEntry: this.getEntryFromDatabase(db, ownerId)! } : {}),
      ...(registeredTagCount ? { tagRegistry: tagRegistryWithAmbiguity(readTagRegistry(db)) } : {}),
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  async deleteEntry(id: string, entryId: string) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const existingRow = db.prepare("SELECT id FROM entries WHERE id = ?").get(entryId);
    if (!existingRow) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const now = new Date().toISOString();
    const referencingIds = select<{ id: string }>(db, "SELECT DISTINCT entry_id AS id FROM entry_sources WHERE target_entry_id = ? AND entry_id <> ?").all(entryId, entryId);
    writeTransaction(db, () => {
      db.prepare("DELETE FROM definitions WHERE entry_id = ?").run(entryId);
      db.prepare("DELETE FROM entry_tags WHERE entry_id = ?").run(entryId);
      db.prepare("DELETE FROM entry_sources WHERE entry_id = ?").run(entryId);
      db.prepare("DELETE FROM entries WHERE id = ?").run(entryId);
      const context = this.baseDictionarySnapshot(id, []);
      referencingIds.forEach(({ id: ownerId }) => this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, ownerId)!, context));
      this.touchDictionary(db, id, now);
    });
    this.invalidateDictionaryCaches(id);
    return {
      id,
      updatedAt: now,
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  async patchEntries(id: string, updates: readonly unknown[] = [], options: EditOptions = {}) {
    const edits = parseEntryPatches(updates);
    await this.requireDictionary(id);
    return this.writeEntryEdits(this.openDictionaryDatabase(id), id, edits, options);
  }

  // The caller has already checked the dictionary. No await between selecting
  // targets and committing a batch computed from their saved lemmas.
  writeEntryEdits(db: DatabaseSync, id: string, edits: Map<string, EntryPatch>, options: EditOptions = {}) {
    const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
    const now = new Date().toISOString();
    const entries: EntryDetail[] = [];
    const ids = [...edits.keys()];
    const nextSettings = Object.hasOwn(options, "settings")
      ? mergeOtherSettings(baseDictionary.settings, options.settings)
      : undefined;
    // Entries saved together with settings follow the settings being saved.
    const projectionDictionary = {
      ...baseDictionary,
      settings: nextSettings || baseDictionary.settings,
    };

    const normalizationChanged = nextSettings !== undefined
      && searchNormalizationSettingsKey(baseDictionary.settings) !== searchNormalizationSettingsKey(nextSettings);
    if (!ids.length && !nextSettings) {
      return {
        id,
        updatedAt: baseDictionary.updatedAt,
        entries: [],
      };
    }
    const registeredTagCount = writeTransaction(db, () => {
      let registered = 0;
      if (nextSettings) {
        this.writeModuleBlob(db, "settings", nextSettings, now);
      }
      const write = this.entryChangeWriter(db, projectionDictionary, { rebuildSearch: normalizationChanged });
      for (const group of chunkArray(ids)) {
        const rows = select<EntryRow>(db, `SELECT ${ENTRY_DETAIL_COLUMNS} FROM entries e WHERE e.id IN (${sqlPlaceholders(group)})`).all(...group);
        const originals = new Map(this.entriesFromRows(db, rows).map(entry => [entry.id, entry]));
        for (const entryId of group) {
          const previous = originals.get(entryId);
          if (!previous) throw apiError("Entry not found", 404, "entry_not_found");
          const result = write({ ...previous, ...edits.get(entryId), updatedAt: now }, { previous });
          registered += result.registered;
          if (options.includeEntries !== false) entries.push(result.entry);
        }
      }
      if (normalizationChanged) this.rebuildNormalizedSearch(db, projectionDictionary);
      this.touchDictionary(db, id, now);
      return registered;
    });
    this.invalidateQuerySessions(id);
    this.refreshRootTopologyEntryRecords(id, db, ids);
    return {
      id,
      updatedAt: now,
      entries,
      ...(nextSettings ? { settings: nextSettings } : {}),
      ...(registeredTagCount ? { tagRegistry: tagRegistryWithAmbiguity(readTagRegistry(db)) } : {}),
    };
  }

  // Whole-dictionary edits computed from saved settings, so the app never needs
  // every entry. A dry run only counts the entries the operation would write.
  async batchUpdateEntries(id: string, { operation, mode, dryRun = false }: IpaBatch) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const where = mode === "missing" ? `WHERE NOT (${hasTextSql("pronunciation")})` : "";
    // Keep String.trim's Unicode whitespace semantics in both modes.
    if (dryRun) {
      let targetCount = 0;
      for (const { lemma } of select<{ lemma: string }>(db, `SELECT lemma FROM entries ${where}`).iterate()) {
        if (lemma.trim()) targetCount++;
      }
      return { operation, targetCount, dryRun: true };
    }
    const ipa = this.baseDictionarySnapshot(id, []).settings.ipa;
    const edits = new Map<string, EntryPatch>();
    const rows = select<{ id: string; lemma: string }>(db, `
      SELECT id, lemma FROM entries ${where} ORDER BY position ASC, id ASC
    `);
    for (const { id: entryId, lemma } of rows.iterate()) {
      if (lemma.trim()) edits.set(entryId, { pronunciation: generateIpaFromLemma(lemma, ipa) });
    }
    const targetCount = edits.size;
    if (!targetCount) return { operation, targetCount: 0, dryRun: false };
    const saved = this.writeEntryEdits(db, id, edits, { includeEntries: false });
    return {
      id,
      updatedAt: saved.updatedAt,
      operation,
      targetCount,
      dryRun: false,
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  async activateDictionary(id: string) {
    await this.withIndexLock(async () => {
      const index = await this.readIndexFile();
      await this.requireDictionaryInIndex(id, index);
      await this.writeIndexFile({ ...index, activeDictionaryId: id });
    });
  }

  async deleteDictionary(id: string) {
    await this.withIndexLock(async () => {
      const index = await this.readIndexFile();
      await this.requireDictionaryInIndex(id, index);
      this.closeDictionary(id);
      await fs.rm(this.dictionaryPath(id), { force: true });
      this.invalidateDictionaryCaches(id);
      const dictionaryIds = index.dictionaryIds.filter((dictionaryId) => dictionaryId !== id);
      const activeDictionaryId = index.activeDictionaryId === id ? dictionaryIds[0] || "" : index.activeDictionaryId;
      await this.writeIndexFile({ ...index, activeDictionaryId, dictionaryIds });
    });
  }

  async updatePreferences(preferences: Partial<Preferences>) {
    const nextIndex = await this.updateIndex((index) => ({
      ...index,
      ...(Object.hasOwn(preferences, "uiLanguage") ? { uiLanguage: preferences.uiLanguage } : {}),
      ...(Object.hasOwn(preferences, "uiTheme") ? { uiTheme: preferences.uiTheme } : {}),
      ...(Object.hasOwn(preferences, "uiSkin") ? { uiSkin: preferences.uiSkin } : {}),
      ...(Object.hasOwn(preferences, "uiDensity") ? { uiDensity: preferences.uiDensity } : {}),
    }));
    return {
      uiLanguage: nextIndex.uiLanguage,
      uiTheme: nextIndex.uiTheme,
      uiSkin: nextIndex.uiSkin,
      uiDensity: nextIndex.uiDensity,
    };
  }

  baseDictionarySnapshot(id: string, modules: []): DictionaryContext;
  baseDictionarySnapshot(id: string, modules: ["morphology"]): TemplateContext;
  baseDictionarySnapshot(id: string, modules: ["docs", "morphology"]): TemplateContext & WithDocs;
  baseDictionarySnapshot(id: string, modules: ("docs" | "morphology")[]) {
    const db = this.openDictionaryDatabase(id);
    const meta = dictionaryMetadata(db, id);
    const blobs = readModuleBlobs(db, "settings", ...modules);
    return {
      ...meta,
      settings: blobs.settings || {},
      tagRegistry: readTagRegistry(db),
      ...(modules.includes("docs") ? { docs: blobs.docs || {} } : {}),
      ...(modules.includes("morphology") ? { morphology: readMorphology(db, blobs.morphology) } : {}),
      entries: [],
    };
  }

  normalizeDictionaryForRuntimeSave(dictionary: DictionaryInput) {
    return normalizeDictionary({
      ...dictionary,
      entries: [],
      corpus: {},
      morphology: {},
    });
  }

  // Re-normalizing a saved owner preserves the item IDs on its linked examples.
  normalizeEntryForSave(baseDictionary: TemplateContext, entry: EntryDetail): EntryDetail;
  normalizeEntryForSave(baseDictionary: TemplateContext, entry: ConvertedEntry): Entry;
  normalizeEntryForSave(baseDictionary: TemplateContext, entry: ConvertedEntry) {
    const validate: EntryMorphologyValidator = createEntryMorphologyValidator(baseDictionary.morphology);
    validate(entry);
    const normalized = normalizeDictionary({
      ...baseDictionary,
      corpus: {},
      morphology: {},
      entries: [entry],
    }).entries[0];
    return normalized;
  }

  touchDictionary(db: DatabaseSync, id: string, updatedAt: string) {
    db.prepare("UPDATE dictionary_meta SET updated_at = ? WHERE id = ?").run(updatedAt, id);
  }

  writeModuleBlob<K extends keyof ModuleBlobs>(db: DatabaseSync, module: K, value: ModuleBlobs[K], updatedAt: string) {
    db.prepare(`
      INSERT INTO module_blobs(module, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(module) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `).run(module, JSON.stringify(value), updatedAt);
  }

  entrySearchWriter(db: DatabaseSync, dictionary: ProjectionContext) {
    const insert = db.prepare(`
      INSERT INTO entry_search_values(
        entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const { normalizeText } = searchSettingsQueryOptions(dictionary.settings.search);
    return (entry: EntryDetail, records: EntrySearchValueRecord[] = entrySearchValueRecords(entry, dictionary, { fields: STATIC_ENTRY_SEARCH_FIELDS })) => {
      for (const record of records) {
        insert.run(
          entry.id, record.field, record.sourceType, record.sourceId, record.sourcePosition,
          record.valueType, record.value, normalizeText(record.value),
        );
      }
    };
  }

  writeEntrySearchProjection(db: DatabaseSync, entry: EntryDetail, dictionary: ProjectionContext) {
    db.prepare("DELETE FROM entry_search_values WHERE entry_id = ?").run(entry.id);
    this.entrySearchWriter(db, dictionary)(entry);
  }

  morphologySearchWriter(db: DatabaseSync, dictionary: FormContext) {
    const insert = db.prepare(`
      INSERT INTO entry_morphology_search_values(
        entry_id, position, template_table_id, row_id, column_id, raw_value, normalized_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const { normalizeText } = searchSettingsQueryOptions(dictionary.settings.search);
    const resolver = createMorphologyResolver(dictionary.morphology);
    return (entry: EntryDetail) => morphologySearchValueRecords(entry, dictionary, resolver).forEach((record) => {
      insert.run(entry.id, record.sourcePosition, record.tableId, record.rowId, record.columnId, record.value, normalizeText(record.value));
    });
  }

  morphologySearchRewriter(db: DatabaseSync, dictionary: FormContext) {
    const clear = db.prepare("DELETE FROM entry_morphology_search_values WHERE entry_id = ?");
    const write = this.morphologySearchWriter(db, dictionary);
    return (entry: EntryDetail) => {
      clear.run(entry.id);
      write(entry);
    };
  }

  writeEntryMorphologySearchProjections(db: DatabaseSync, entryIds: string[], dictionary: FormContext) {
    if (!entryIds.length) return;
    const write = this.morphologySearchWriter(db, dictionary);
    chunkArray(entryIds).forEach((ids) => {
      db.prepare(`DELETE FROM entry_morphology_search_values WHERE entry_id IN (${sqlPlaceholders(ids)})`).run(...ids);
      const rows = select<EntryRow>(db, `
        SELECT ${ENTRY_DETAIL_COLUMNS}
        FROM entries e
        WHERE e.id IN (${sqlPlaceholders(ids)})
        ORDER BY e.position ASC, e.id ASC
      `).all(...ids);
      this.entriesFromRows(db, rows).forEach(write);
    });
  }

  // Both projections are empty inside the caller's transaction. Read details
  // once, in database order, including canonical tags and linked example text.
  // Only projection tables change while the entries cursor is open.
  writeAllEntrySearchProjections(db: DatabaseSync, dictionary: FormContext) {
    const writeStatic = this.entrySearchWriter(db, dictionary);
    const writeForms = this.morphologySearchWriter(db, dictionary);
    const rows: EntryRow[] = [];
    const flush = () => {
      for (const entry of this.entriesFromRows(db, rows)) {
        writeStatic(entry);
        writeForms(entry);
      }
      rows.length = 0;
    };
    for (const row of select<EntryRow>(db, `SELECT ${ENTRY_DETAIL_COLUMNS} FROM entries e ORDER BY e.position ASC`).iterate()) {
      rows.push(row);
      if (rows.length === SQL_BATCH_SIZE) flush();
    }
    if (rows.length) flush();
  }

  // A transaction can update one entry, create a source and bind its owner,
  // or apply a batch. All three compare against the pre-write detail.
  entryChangeWriter(db: DatabaseSync, dictionary: FormContext, { rebuildSearch = false } = {}) {
    const writeRows = createEntryRowWriter(db);
    let readTarget: ReturnType<typeof select<{ id: string; lemma: string }>> | undefined;
    let writeFields: ReturnType<SqliteDictionaryRepository["entrySearchWriter"]> | undefined;
    let removeField: StatementSync | undefined;
    let replaceForms: ((entry: EntryDetail) => void) | undefined;
    let matcher: ReturnType<typeof createMorphologyMatcher> | undefined;
    const getMatcher = () => matcher ??= createMorphologyMatcher(dictionary.morphology.slots);
    return (entry: EntryDetail, target: EntryTarget) => {
      const previous = target.previous;
      // Register in input order. Field patches retain unchanged arrays by
      // reference, including the canonical tag order from the original read.
      let registered = 0;
      if (previous?.tags !== entry.tags || previous?.definitions !== entry.definitions) {
        const previousTags = previous && new Set(effectiveEntryTags(previous));
        const tags = effectiveEntryTags(entry).filter(tag => !previousTags?.has(tag));
        if (tags.length) registered = registerTags(db, tags);
      }
      const sources = previous?.etymology === entry.etymology ? entry.etymology.sources : entry.etymology.sources.map(source => {
        if (!source.entryId) return source;
        readTarget ||= select<{ id: string; lemma: string }>(db, "SELECT id, lemma FROM entries WHERE id = ?");
        const bound = readTarget.get(source.entryId);
        if (!bound) throw apiError("Source target not found", 400, "invalid_source_target", { entryId: source.entryId });
        return { entryId: source.entryId, text: bound.lemma || bound.id };
      });
      const next = {
        ...entry,
        tags: previous?.tags === entry.tags ? entry.tags : canonicalTags(entry.tags),
        definitions: previous?.definitions === entry.definitions ? entry.definitions
          : entry.definitions.map(row => ({ ...row, tags: canonicalTags(row.tags) })),
        etymology: { ...entry.etymology, sources },
      };
      const result = { registered, entry: next };
      writeRows(next, target);
      if (previous && previous.lemma !== next.lemma) {
        this.renameSourceReferences(db, next, dictionary);
      }
      if (rebuildSearch) return result;

      if (previous) {
        for (const { field, clear, records } of changedSearchFields(previous, next, dictionary)) {
          if (clear) {
            removeField ||= db.prepare("DELETE FROM entry_search_values WHERE entry_id = ? AND field = ?");
            removeField.run(next.id, field);
          }
          if (records.length) {
            writeFields ||= this.entrySearchWriter(db, dictionary);
            writeFields(next, records);
          }
        }
        if (entryFormsChanged(previous, next, getMatcher)) {
          replaceForms ||= this.morphologySearchRewriter(db, dictionary);
          replaceForms(next);
        }
      } else {
        this.entrySearchWriter(db, dictionary)(next);
        this.morphologySearchWriter(db, dictionary)(next);
      }
      return result;
    };
  }

  renameSourceReferences(db: DatabaseSync, entry: EntryDetail, dictionary: ProjectionContext) {
    const text = entry.lemma || entry.id;
    const updated = db.prepare("UPDATE entry_sources SET source_text = ? WHERE target_entry_id = ?").run(text, entry.id);
    if (!updated.changes) return;
    // A rename changes only the bound text. Its owner, position and target ID
    // are stable. Free text with the same spelling has a different locator.
    const normalized = searchSettingsQueryOptions(dictionary.settings.search).normalizeText(text);
    db.prepare(`
      UPDATE entry_search_values SET raw_value = ?, normalized_value = ?
      WHERE entry_id IN (SELECT entry_id FROM entry_sources WHERE target_entry_id = ?)
        AND field = 'etymology' AND source_type = 'etymologySource' AND source_id = ?
    `).run(text, normalized, entry.id, entry.id);
  }

  exportDictionarySnapshot(id: string): DictionaryExport {
    const db = this.openDictionaryDatabase(id);
    const meta = dictionaryMetadata(db, id);
    const blobs = readModuleBlobs(db);
    const morphologyBlob = blobs.morphology;
    const tagRegistry = readTagRegistry(db);
    const entries = this.entriesFromRows(
      db,
      select<EntryRow>(db, `SELECT ${ENTRY_DETAIL_COLUMNS} FROM entries e ORDER BY e.position ASC, e.lemma ASC, e.id ASC`).all(),
    );
    return {
      id: meta.id,
      name: meta.name,
      language: meta.language,
      description: meta.description,
      settings: blobs.settings || {},
      tagRegistry,
      docs: blobs.docs || {},
      corpus: {
        items: select<DictionaryExport["corpus"]["items"][number]>(db, `
          SELECT ci.id, ci.name, ci.group_name AS "group", ci.content, ci.created_at AS createdAt, ci.updated_at AS updatedAt
          FROM corpus_items ci
          ORDER BY ${CORPUS_ITEM_ORDER_SQL}
        `).all().map((row) => ({ ...row })),
      },
      morphology: readMorphology(db, morphologyBlob),
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      entries: entries.map(entry => ({
        ...entry,
        tags: arrangeTags(entry.tags, tagRegistry),
        definitions: entry.definitions.map(definition => ({
          ...definition,
          tags: arrangeTags(definition.tags, tagRegistry),
          examples: definition.examples.map(({ itemId }) => ({ itemId })),
        })),
      })),
    };
  }

  writeDictionaryToDatabase(db: DatabaseSync, dictionary: DictionarySnapshot) {
    const targets = new Map(dictionary.entries.map((entry) => [entry.id, entry]));
    dictionary.entries.forEach((entry) => {
      entry.etymology.sources = entry.etymology.sources.map((source) => {
        if (!source.entryId) return source;
        const target = targets.get(source.entryId);
        if (!target) throw apiError("Source target not found", 400, "invalid_source_target", { entryId: source.entryId });
        return { entryId: target.id, text: target.lemma || target.id };
      });
    });
    const now = new Date().toISOString();
    writeTransaction(db, () => {
      db.exec(`
        DELETE FROM entry_morphology_search_values;
        DELETE FROM entry_search_values;
        DELETE FROM definition_examples;
        DELETE FROM corpus_items;
        DELETE FROM definition_tags;
        DELETE FROM definitions;
        DELETE FROM entry_tags;
        DELETE FROM tag_registry;
        DELETE FROM entry_sources;
        DELETE FROM entry_morphology_tables;
        DELETE FROM morphology_template_cells;
        DELETE FROM morphology_template_tables;
        DELETE FROM morphology_slots;
        DELETE FROM entries;
        DELETE FROM module_blobs;
        DELETE FROM dictionary_meta;
      `);
      db.prepare(`
        INSERT INTO dictionary_meta(id, name, language, description, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        dictionary.id,
        dictionary.name || "",
        dictionary.language || "",
        dictionary.description || "",
        dictionary.createdAt || now,
        dictionary.updatedAt || now,
      );

      const insertBlob = db.prepare(`
        INSERT INTO module_blobs(module, value_json, updated_at)
        VALUES (?, ?, ?)
      `);
      ([
        ["settings", dictionary.settings],
        ["docs", dictionary.docs],
        ["morphology", morphologyModuleBlob(dictionary.morphology)],
      ] as const).forEach(([module, value]) => {
        insertBlob.run(module, JSON.stringify(value), dictionary.updatedAt || now);
      });
      writeMorphologyPlan(
        db,
        planMorphologyWrite(normalizeMorphology(), dictionary.morphology),
        dictionary.updatedAt || now,
        { preserveTimestamps: true },
      );
      writeTagRegistry(db, dictionary.tagRegistry);
      const normalizeSearchText = searchSettingsQueryOptions(dictionary.settings.search).normalizeText;
      // The table was cleared above. Interleaved groups each start at zero.
      const insertCorpus = corpusItemWriter(db, normalizeSearchText);
      const positions = new Map<string, number>();
      for (const item of dictionary.corpus.items) {
        // SQLite binds UTF-8. Lone surrogates and U+FFFD share a group.
        const group = item.group.toWellFormed();
        const position = positions.get(group) ?? 0;
        insertCorpus(item, position);
        positions.set(group, position + 1);
      }

      const writeRows = createEntryRowWriter(db);
      dictionary.entries.forEach((entry, position) => writeRows(entry, { position }));

      this.writeAllEntrySearchProjections(db, dictionary);
    });
  }

  async readState() {
    return this.withIndexLock(async () => {
      const index = await this.readIndexFile();
      const dictionaries: DictionaryIndexRow[] = [];
      for (const id of index.dictionaryIds) {
        // Only a missing database file permits pruning. Metadata failures
        // must propagate without publishing a partial dictionary list.
        if (await this.dictionaryFileExists(id)) dictionaries.push(this.dictionaryMetadataFromDatabase(id));
      }

      const dictionaryIds = dictionaries.map((dictionary) => dictionary.id);
      const activeDictionaryId = dictionaryIds.includes(index.activeDictionaryId) ? index.activeDictionaryId : dictionaryIds[0] || "";
      if (dictionaryIds.length !== index.dictionaryIds.length || activeDictionaryId !== index.activeDictionaryId) {
        await this.writeIndexFile({ ...index, activeDictionaryId, dictionaryIds });
      }
      return {
        activeDictionaryId,
        dictionaries,
        uiLanguage: index.uiLanguage,
        uiTheme: index.uiTheme,
        uiSkin: index.uiSkin,
        uiDensity: index.uiDensity,
      };
    });
  }

  close() {
    super.close();
    this.querySessionCache.clear();
    this.rootTopologyCache.clear();
    this.entryFilterFactsCache.clear();
    this.tagCountCache.clear();
    this.morphologyMatchGroupCache.clear();
  }
}

function reserveDictionaryId(value: unknown) {
  if (value != null && typeof value !== "string") {
    throw apiError("Invalid dictionary id", 400, "invalid_dictionary_id");
  }
  const existing = value?.trim();
  return existing || `dict-${crypto.randomUUID()}`;
}
