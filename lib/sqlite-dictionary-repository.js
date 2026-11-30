const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const path = require("node:path");
const { apiError } = require("./api-error");
const { normalizeUiDensity } = require("./dictionary-data-model");
const {
  createMorphologyResolver,
  morphologyMatchContexts,
  morphologySearchValueRecords,
  normalizeMorphology,
  normalizeMorphologyFunctions,
} = require("./morphology-model");
const {
  createEntryMorphologyValidator,
  normalizeMorphologyAssignmentInput,
  normalizeMorphologyInput,
} = require("./morphology-validation");
const { planMorphologyWrite } = require("./morphology-write-plan");
const {
  arrangeTags,
  effectiveEntryTags,
  entryParts,
  tagRank,
  tagRegistryWithAmbiguity,
} = require("./tag-model");
const { applyTagRegistryChange } = require("./tag-registry-change");
const { generateIpaFromLemma } = require("./ipa-model");
const {
  ENTRY_SEARCH_FIELD_KEYS,
  STATIC_ENTRY_SEARCH_FIELDS,
  entrySearchValueRecords,
  normalizedTextMatches,
  normalizeFuzzyFields,
  normalizeEntrySearchSettings,
  normalizeSearchFields,
  rankLemmaCandidates,
  searchSettingsQueryOptions,
} = require("./entry-search-model");
const {
  normalizeSearchText,
  normalizeStructuralKey,
} = require("./search-normalization-model");
const {
  buildOrthographyDistribution,
  normalizedOrthographyMatches,
} = require("./orthography-model");
const {
  EntryQueryValidationError,
  normalizeEntryFilterFactsRequest,
  normalizeEntryQuery,
} = require("./entry-query-model");
const {
  AnalysisQueryValidationError,
  buildAnalysisWidgets,
  normalizeAnalysisQuery,
  planAnalysisQuery,
} = require("./analysis-query-model");
const {
  QuerySessionCache,
  createQueryDescriptor,
  queryDescriptorKey,
} = require("./query-session-cache");
const { RootTopologyCache } = require("./root-topology-cache");
const {
  EntryOverviewValidationError,
  buildEntryOverview,
  normalizeOverviewTimeZone,
} = require("./entry-overview-model");
const { glossGroupToExpex, glossSearchText } = require("./gloss-model");
const { normalizeCorpusItem } = require("./dictionary-data-model");
const { buildEtymologyGraph } = require("./etymology-graph-model");

const ENTRY_PATCH_ALLOWED_FIELDS = new Set(["pronunciation", "tags"]);
const ROOT_GROUP_QUERY_LIMIT_DEFAULT = 100;
const ROOT_GROUP_QUERY_LIMIT_MAX = 100;
const SOURCE_CANDIDATE_LIMIT_MAX = 50;
const NO_PART_FILTER_VALUE = "__conlexicon_no_part__";
const SQLITE_FUZZY_MATCH_FUNCTION = "conlexicon_fuzzy_match";
// Read the database through a memory map of the file instead of SQLite's page
// cache, which defaults to 2 MB. A search scans the search projections, and a
// large dictionary's are hundreds of megabytes, so the default cache reread
// every page on every search. The map is the operating system's file cache: it
// is not sized per connection and gives memory back under pressure. This is
// SQLite's largest default map; a larger file is mapped up to it and read
// normally beyond. Writes do not go through the map.
const SQLITE_MMAP_SIZE = 0x7fff0000;
const SQLITE_ORTHOGRAPHY_MATCH_FUNCTION = "conlexicon_orthography_match";
const ANALYSIS_FEATURE_ENTRY_RECORDS_SQL = `
  SELECT id, lemma, pronunciation
  FROM entries
  WHERE TRIM(COALESCE(pronunciation, '')) <> ''
  ORDER BY position ASC, id ASC
`;
// Definition tags of a set of entries, in definition order, then canonical tag order.
const DEFINITION_TAGS_BY_ENTRY_SQL = (placeholders) => `
  SELECT tags.definition_id AS definitionId, tags.tag
  FROM definition_tags tags
  JOIN definitions definition ON definition.id = tags.definition_id
  WHERE tags.entry_id IN (${placeholders})
  ORDER BY tags.entry_id ASC, definition.position ASC, tags.tag ASC
`;
const DEFINITION_EXAMPLES_BY_ENTRY_SQL = (placeholders) => `
  SELECT examples.definition_id AS definitionId, examples.item_id AS itemId, item.content
  FROM definition_examples examples
  JOIN corpus_items item ON item.id = examples.item_id
  WHERE examples.entry_id IN (${placeholders})
  ORDER BY examples.entry_id ASC, examples.definition_id ASC, examples.position ASC
`;
// Definition tags that the entry itself does not carry, once per entry.
function definitionOnlyTagRowsSql(condition = "") {
  return `
    SELECT DISTINCT entry_id, tag
    FROM definition_tags definition_only
    WHERE NOT EXISTS (
      SELECT 1 FROM entry_tags own
      WHERE own.entry_id = definition_only.entry_id AND own.tag = definition_only.tag
    )${condition ? ` AND ${condition}` : ""}
  `;
}
// An entry's effective tags as a set: its own tags plus its definitions' tags.
// The two branches are disjoint and entry tags are unique per entry, so every
// (entry_id, tag) row appears once without UNION de-duplication. SQL only
// answers set membership and counts. `condition` filters both branches alike, so it may
// reference only `entry_id` and `tag`, and its parameters are bound twice.
function effectiveTagRowsSql(condition = "") {
  return `
    SELECT entry_id, tag FROM entry_tags${condition ? ` WHERE ${condition}` : ""}
    UNION ALL
    ${definitionOnlyTagRowsSql(condition)}
  `;
}
const ENTRY_SEARCH_FIELD_BITS = new Map(
  ENTRY_SEARCH_FIELD_KEYS.map((field, index) => [field, 2 ** index]),
);

let cachedSqliteModule = null;
let sqliteLoadAttempted = false;

function sqliteUnavailableError(error) {
  return apiError("SQLite runtime is not available", 500, "sqlite_runtime_unavailable", {
    cause: error?.code || error?.message || "unknown",
  });
}

function loadSqliteModule() {
  if (cachedSqliteModule) {
    return cachedSqliteModule;
  }
  try {
    // Keep the import lazy so unsupported runtimes receive a structured startup error.
    cachedSqliteModule = require("node:sqlite");
    return cachedSqliteModule;
  } catch (error) {
    sqliteLoadAttempted = true;
    throw sqliteUnavailableError(error);
  }
}

function sqliteRuntimeAvailable() {
  try {
    loadSqliteModule();
    return true;
  } catch {
    return false;
  }
}

function registerSqliteFunctions(db) {
  db.function(SQLITE_FUZZY_MATCH_FUNCTION, { deterministic: true }, (normalizedValue, normalizedQuery) => (
    normalizedTextMatches(
      String(normalizedValue || ""),
      String(normalizedQuery || ""),
      true,
    ) ? 1 : 0
  ));
  db.function(SQLITE_ORTHOGRAPHY_MATCH_FUNCTION, { deterministic: true }, (lemma, category, value) => (
    normalizedOrthographyMatches(lemma, {
      category,
      value,
    }) ? 1 : 0
  ));
}

const normalizeText = normalizeSearchText;

// Same order as SQLite's BINARY collation, which compares UTF-8 bytes.
function compareBinary(left, right) {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}

// The server keeps tag lists in canonical order, which reads return from SQL.
// It has no meaning of its own: display order comes from the tag registry.
function canonicalTags(tags) {
  return [...tags].sort(compareBinary);
}

function withArrangedTags(entry, arrange) {
  return {
    ...entry,
    tags: arrange(entry.tags),
    definitions: entry.definitions.map((definition) => ({ ...definition, tags: arrange(definition.tags) })),
  };
}

function orderedStringsEqual(left = [], right = []) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function normalizeQueryWindowOffset(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (!/^\d+$/.test(String(value))) {
    throw apiError("Invalid query window offset", 400, "invalid_query_window_offset");
  }
  const offset = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(offset)) {
    throw apiError("Invalid query window offset", 400, "invalid_query_window_offset");
  }
  return offset;
}

function morphologyModuleBlob(morphology) {
  return { functions: morphology.functions };
}

function morphologyCellFromRow({ rowId, columnId, kind, sourceText, value, targetRowId, targetColumnId }) {
  const coordinates = { rowId, columnId, kind };
  if (kind === "rule") return { ...coordinates, sourceText };
  if (kind === "form") return { ...coordinates, value };
  if (kind === "refer") return { ...coordinates, targetRowId, targetColumnId };
  return coordinates;
}

function searchNormalizationSettings(settings = {}) {
  return searchSettingsQueryOptions(settings.search).normalization;
}

function searchNormalizationSettingsKey(settings = {}) {
  return JSON.stringify(searchNormalizationSettings(settings));
}

function entrySelectColumns(alias = "e") {
  const prefix = alias ? `${alias}.` : "";
  return `
    ${prefix}id AS id,
    ${prefix}position AS position,
    ${prefix}lemma AS lemma,
    ${prefix}pronunciation AS pronunciation,
    ${prefix}notes AS notes,
    ${prefix}etymology_description AS etymologyDescription,
    ${prefix}morphology_mode AS morphologyMode,
    ${prefix}created_at AS createdAt,
    ${prefix}updated_at AS updatedAt
  `;
}

const MORPHOLOGY_PREVIEW_SAMPLE_LIMIT = 20;

function chunkArray(items, size = 500) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

// Canonical form of a deletion summary, or "" when the confirmation is malformed.
function morphologyReferenceSummaryKey(summary) {
  const count = (value) => Number.isInteger(value) && value > 0;
  const optionalId = (value) => value === undefined || (typeof value === "string" && Boolean(value));
  if (!summary || typeof summary !== "object" || !count(summary.referenceCount) || !Array.isArray(summary.targets)) {
    return "";
  }
  const targets = [];
  for (const target of summary.targets) {
    if (!target || typeof target !== "object" || typeof target.tableId !== "string" || !target.tableId
      || !optionalId(target.rowId) || !optionalId(target.columnId) || !count(target.entryCount)) {
      return "";
    }
    targets.push(JSON.stringify([target.tableId, target.rowId || "", target.columnId || "", target.entryCount]));
  }
  return JSON.stringify([summary.referenceCount, targets.sort()]);
}

// Previews carry each definition's own parts of speech and no other tags.
function definitionPreviews(entry = {}, dictionary = {}) {
  return (entry.definitions || []).map((definition, index) => ({
    id: definition.id || "",
    position: Number.isInteger(definition.position) ? definition.position : index,
    meaning: definition.meaning || "",
    parts: entryParts({ tags: definition.tags }, dictionary.tagRegistry),
  }));
}

function entrySummary(entry = {}, dictionary = {}) {
  const effectiveTags = effectiveEntryTags(entry);
  return {
    id: entry.id,
    lemma: entry.lemma || "",
    pronunciation: entry.pronunciation || "",
    tags: Array.isArray(entry.tags) ? entry.tags : [],
    effectiveTags,
    definitionPreviews: definitionPreviews(entry, dictionary),
    createdAt: entry.createdAt || "",
    updatedAt: entry.updatedAt || "",
    parts: entryParts({ tags: effectiveTags }, dictionary.tagRegistry),
  };
}

function normalizeRepositoryEntryQuery(query = {}) {
  try {
    return normalizeEntryQuery(query);
  } catch (error) {
    if (error instanceof EntryQueryValidationError) {
      throw apiError(error.message, 400, error.code || "invalid_entry_query", error.details);
    }
    throw error;
  }
}

function normalizeRepositoryEntryFilterFactsRequest(request = {}) {
  try {
    return normalizeEntryFilterFactsRequest(request);
  } catch (error) {
    if (error instanceof EntryQueryValidationError) {
      throw apiError(error.message, 400, error.code || "invalid_entry_filter_facts_request", error.details);
    }
    throw error;
  }
}

function normalizeRepositoryAnalysisQuery(query = {}) {
  try {
    return normalizeAnalysisQuery(query);
  } catch (error) {
    if (error instanceof AnalysisQueryValidationError) {
      throw apiError(error.message, 400, error.code || "invalid_analysis_query", error.details);
    }
    throw error;
  }
}

function normalizeSourceCandidateQuery(body) {
  const invalid = (message, details) => apiError(message, 400, "invalid_source_candidate_query", details);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw invalid("Source candidate query must be an object");
  }
  const { q, ownerEntryId = "", excludeEntryIds = [], limit = SOURCE_CANDIDATE_LIMIT_MAX } = body;
  if (typeof q !== "string") {
    throw invalid("Source candidate query text must be a string", { field: "q" });
  }
  if (typeof ownerEntryId !== "string") {
    throw invalid("ownerEntryId must be a string", { field: "ownerEntryId" });
  }
  if (!Array.isArray(excludeEntryIds) || excludeEntryIds.some((entryId) => typeof entryId !== "string")) {
    throw invalid("excludeEntryIds must be an array of strings", { field: "excludeEntryIds" });
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > SOURCE_CANDIDATE_LIMIT_MAX) {
    throw invalid(`Source candidate limit must be between 1 and ${SOURCE_CANDIDATE_LIMIT_MAX}`, {
      field: "limit",
      maxLimit: SOURCE_CANDIDATE_LIMIT_MAX,
    });
  }
  return { q: q.trim(), ownerEntryId, excludeEntryIds, limit };
}

function normalizeRootGroupQuery(query = {}) {
  const rawLimit = query.limit;
  const hasLimit = rawLimit !== undefined && rawLimit !== null && rawLimit !== "";
  const limit = !hasLimit
    ? ROOT_GROUP_QUERY_LIMIT_DEFAULT
    : Number(rawLimit);
  if (
    hasLimit
    && (
      !/^[1-9]\d*$/.test(String(rawLimit))
      || !Number.isSafeInteger(limit)
      || limit > ROOT_GROUP_QUERY_LIMIT_MAX
    )
  ) {
    throw apiError(
      `Root group query limit must be between 1 and ${ROOT_GROUP_QUERY_LIMIT_MAX}`,
      400,
      "invalid_root_group_query_limit",
      { value: rawLimit, maxLimit: ROOT_GROUP_QUERY_LIMIT_MAX },
    );
  }
  return {
    q: String(query.q || query.query || "").trim(),
    sort: ["lemmaAsc", "lemmaDesc", "updatedAsc", "updatedDesc", "createdAsc", "createdDesc"].includes(query.sort)
      ? query.sort
      : "lemmaAsc",
    searchFields: normalizeSearchFields(query.fields || query.searchFields),
    fuzzyFields: normalizeFuzzyFields(query.fuzzyFields),
    limit,
    cursor: String(query.cursor || ""),
    windowOffset: normalizeQueryWindowOffset(query.windowOffset),
    offset: 0,
  };
}

function normalizeRootGroupEntriesQuery(query = {}) {
  return {
    q: String(query.q || query.query || "").trim(),
    sort: ["lemmaAsc", "lemmaDesc", "updatedAsc", "updatedDesc", "createdAsc", "createdDesc"].includes(query.sort)
      ? query.sort
      : "lemmaAsc",
    searchFields: normalizeSearchFields(query.fields || query.searchFields),
    fuzzyFields: normalizeFuzzyFields(query.fuzzyFields),
  };
}

function sqlPlaceholders(values) {
  return values.map(() => "?").join(", ");
}

function sqlOrderClause(sort = "lemmaAsc", alias = "e") {
  if (sort === "lemmaDesc") {
    return `${alias}.sort_key DESC, ${alias}.lemma DESC, ${alias}.position ASC, ${alias}.id ASC`;
  }
  if (sort === "updatedAsc") {
    return `${alias}.updated_at ASC, ${alias}.sort_key ASC, ${alias}.lemma ASC, ${alias}.position ASC, ${alias}.id ASC`;
  }
  if (sort === "updatedDesc") {
    return `${alias}.updated_at DESC, ${alias}.sort_key DESC, ${alias}.lemma DESC, ${alias}.position ASC, ${alias}.id ASC`;
  }
  if (sort === "createdAsc") {
    return `${alias}.created_at ASC, ${alias}.sort_key ASC, ${alias}.lemma ASC, ${alias}.position ASC, ${alias}.id ASC`;
  }
  if (sort === "createdDesc") {
    return `${alias}.created_at DESC, ${alias}.sort_key DESC, ${alias}.lemma DESC, ${alias}.position ASC, ${alias}.id ASC`;
  }
  return `${alias}.sort_key ASC, ${alias}.lemma ASC, ${alias}.position ASC, ${alias}.id ASC`;
}

// SQLite compares TEXT byte by byte in UTF-8, which is code point order. UTF-16
// code units put surrogate pairs below U+E000–U+FFFF, so those two ranges swap.
function compareSqlText(left, right) {
  const a = String(left ?? "");
  const b = String(right ?? "");
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a.charCodeAt(index);
    const y = b.charCodeAt(index);
    if (x !== y) {
      const rank = (unit) => (unit >= 0xe000 ? unit - 0x800 : unit >= 0xd800 ? unit + 0x2000 : unit);
      return rank(x) - rank(y);
    }
  }
  return a.length - b.length;
}

// sqlOrderClause() for records held in memory ({ id, lemma, sortKey, position,
// createdAt, updatedAt }). Root mode sorts its groups with this, so both list
// modes order entries alike and the navigator's segments, cut by the first unit
// of sort_key, are whole in either.
function compareEntryRecordsInSqlOrder(left, right, sort = "lemmaAsc") {
  const direction = sort.endsWith("Desc") ? -1 : 1;
  const time = sort.startsWith("updated") ? "updatedAt" : sort.startsWith("created") ? "createdAt" : "";
  return (time ? compareSqlText(left[time], right[time]) * direction : 0)
    || compareSqlText(left.sortKey, right.sortKey) * direction
    || compareSqlText(left.lemma, right.lemma) * direction
    || (left.position - right.position)
    || compareSqlText(left.id, right.id);
}

function canUseSqlEntryQuery(query) {
  return !query.search.text;
}

function querySearchText(query) {
  return query.search?.text ?? query.q ?? "";
}

function querySearchFields(query) {
  const fields = query.search?.fields ?? query.searchFields ?? query.fields ?? [];
  return fields instanceof Set ? [...fields] : Array.isArray(fields) ? fields : [];
}

function queryFuzzyFields(query) {
  const fields = query.search?.fuzzyFields ?? query.fuzzyFields ?? [];
  return fields instanceof Set ? [...fields] : Array.isArray(fields) ? fields : [];
}

function mergeOtherSettings(existingSettings = {}, settings = {}) {
  const { ipa: _ignoredIpa, ...otherSettings } = settings || {};
  return {
    ...(existingSettings || {}),
    ...otherSettings,
    ipa: existingSettings?.ipa,
  };
}

// Corpus search matches this derived text: the name, the group and the gloss
// with its markup removed, normalized like entry search values.
function corpusItemNormalizedText(item, normalizeSearchText) {
  return normalizeSearchText([item.name, item.group, glossSearchText(item.content)].filter(Boolean).join("\n"));
}

// How many definitions link an item (`ci`), for the single item and the list
// windows alike; counted per item through idx_definition_examples_item.
const CORPUS_ITEM_LINK_COUNT_SQL = "(SELECT COUNT(*) FROM definition_examples de WHERE de.item_id = ci.id)";

const CORPUS_ITEM_ORDER_SQL = "(ci.group_name = '') ASC, ci.group_name ASC, ci.position ASC, ci.id ASC";

function corpusItemDto(row) {
  return {
    id: row.id,
    name: row.name,
    group: row.groupName,
    content: row.content,
    linkCount: row.linkCount || 0,
    createdAt: row.createdAt || "",
    updatedAt: row.updatedAt || "",
  };
}

class SqliteDictionaryRepository {
  constructor({
    dataDir,
    defaultIndex,
    normalizeDictionary,
    normalizeUiLanguage,
    normalizeUiSkin,
    normalizeUiTheme,
    validateDictionary,
    querySessionCache,
    querySessionCacheOptions,
    rootTopologyCache,
    rootTopologyCacheOptions,
    queryProcessEpoch,
  }) {
    this.dataDir = dataDir;
    this.dictionariesDir = path.join(dataDir, "dictionaries");
    this.indexPath = path.join(dataDir, "index.json");
    this.indexQueue = Promise.resolve();
    this.defaultIndex = defaultIndex;
    this.normalizeDictionary = normalizeDictionary || ((dictionary) => dictionary);
    this.normalizeUiLanguage = normalizeUiLanguage || ((value) => value || "zh");
    this.normalizeUiSkin = normalizeUiSkin || ((value) => ["layered-glass", "liquid-glass"].includes(value) ? value : "classic");
    this.normalizeUiTheme = normalizeUiTheme || ((value) => value || "light");
    this.validateDictionary = validateDictionary || (() => {});
    this.connections = new Map();
    this.querySessionCache = querySessionCache || new QuerySessionCache(querySessionCacheOptions);
    this.rootTopologyCache = rootTopologyCache || new RootTopologyCache(rootTopologyCacheOptions);
    this.entryFilterFactsCache = new Map();
    this.tagIdentitySnapshotCache = new Map();
    this.morphologyMatchGroupCache = new Map();
    this.queryProcessEpoch = String(queryProcessEpoch || crypto.randomUUID());
  }

  static isRuntimeAvailable() {
    return sqliteRuntimeAvailable();
  }

  static runtimeLoadAttempted() {
    return sqliteLoadAttempted;
  }

  async ensureDataStore() {
    await fs.mkdir(this.dictionariesDir, { recursive: true });
    await this.withIndexLock(async () => {
      try {
        await fs.access(this.indexPath);
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }
        await this.writeIndexFile(this.defaultIndex);
      }
    });
  }

  async initializeDictionaryDatabase(id, metadata = {}) {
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

  async importDictionarySnapshot(dictionary, { overwrite = true } = {}) {
    const normalized = this.normalizeDictionary(dictionary);
    this.validateDictionary(normalized);
    await this.ensureDataStore();
    return this.withIndexLock(async () => {
      const previousIndex = await this.readIndexFile();
      let fileExisted = true;
      try {
        await fs.access(this.dictionaryPath(normalized.id));
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }
        fileExisted = false;
      }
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

  async getDictionaryMeta(id) {
    await this.requireDictionary(id);
    return this.dictionaryMetadataFromDatabase(id);
  }

  async getDictionarySnapshot(id) {
    await this.requireDictionary(id);
    return this.exportDictionarySnapshot(id);
  }

  // What the app keeps for the active dictionary: everything but the entries,
  // which it reads through the query endpoints.
  async getDictionaryWorkspace(id) {
    await this.requireDictionary(id);
    const { entries: _entries, ...workspace } = this.baseDictionarySnapshot(id, ["docs", "morphology"]);
    return {
      ...workspace,
      tagRegistry: tagRegistryWithAmbiguity(workspace.tagRegistry),
      summary: this.dictionarySummaryFromDatabase(this.openDictionaryDatabase(id)),
    };
  }

  dictionaryMetadataFromDatabase(id) {
    const db = this.openDictionaryDatabase(id);
    const meta = db.prepare(`
      SELECT id, name, language, description, created_at AS createdAt, updated_at AS updatedAt
      FROM dictionary_meta
      WHERE id = ?
    `).get(id);
    if (!meta) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    return {
      id: meta.id,
      name: meta.name,
      language: meta.language || "",
      description: meta.description || "",
      createdAt: meta.createdAt || "",
      updatedAt: meta.updatedAt || "",
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  dictionaryQueryContext(id) {
    return this.baseDictionarySnapshot(id, []);
  }

  invalidateQuerySessions(id) {
    this.querySessionCache.invalidateDictionary(id);
    this.entryFilterFactsCache.delete(String(id || ""));
    this.tagIdentitySnapshotCache.delete(String(id || ""));
    this.morphologyMatchGroupCache.delete(String(id || ""));
  }

  invalidateRootTopology(id) {
    this.rootTopologyCache.invalidateDictionary(id);
  }

  invalidateDictionaryCaches(id) {
    this.invalidateQuerySessions(id);
    this.invalidateRootTopology(id);
  }

  refreshRootTopologyEntryRecords(id, db, entryIds = []) {
    const uniqueIds = [...new Set(entryIds.filter(Boolean))];
    if (!uniqueIds.length) {
      return false;
    }
    const records = [];
    chunkArray(uniqueIds).forEach((entryIdChunk) => {
      records.push(...db.prepare(`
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

  querySessionGeneration(id) {
    return this.querySessionCache.generation(id);
  }

  analysisFeatureEntryRecords(id) {
    const db = this.openDictionaryDatabase(id);
    return db.prepare(ANALYSIS_FEATURE_ENTRY_RECORDS_SQL).all();
  }

  ipaDistributionFeatureInput(id) {
    const db = this.openDictionaryDatabase(id);
    return {
      dictionaryEntryCount: Number(
        db.prepare("SELECT COUNT(*) AS entryCount FROM entries").get()?.entryCount || 0,
      ),
      records: db.prepare(ANALYSIS_FEATURE_ENTRY_RECORDS_SQL).all(),
    };
  }

  morphologyAnalysisFeatureInput(id) {
    const db = this.openDictionaryDatabase(id);
    const slots = this.morphologyTemplateSlotsFromDatabase(db, { includeContents: false });
    const entries = db.prepare(`
      SELECT id, lemma, morphology_mode AS morphologyMode
      FROM entries
      ORDER BY position ASC, id ASC
    `).all().map((row) => ({
      ...row,
      tags: [],
      definitions: [],
      morphologyTables: [],
    }));
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    this.collectMorphologyMatchTags(db, entriesById);
    db.prepare(`
      SELECT et.entry_id AS entryId, et.template_table_id AS tableId, COUNT(ov.entry_id) AS overrideCellCount
      FROM entry_morphology_tables et
      LEFT JOIN entry_morphology_cell_overrides ov
        ON ov.entry_id = et.entry_id AND ov.template_table_id = et.template_table_id
      GROUP BY et.entry_id, et.template_table_id
      ORDER BY et.entry_id ASC, et.position ASC, et.template_table_id ASC
    `).all().forEach(({ entryId, tableId, overrideCellCount }) => {
      entriesById.get(entryId).morphologyTables.push({ tableId, overrideCellCount });
    });
    return { dictionary: { id, morphology: { slots } }, entries };
  }

  // Only automatic entries need matching inputs. The LEFT JOIN keeps untagged
  // definitions as separate contexts when another definition has tags.
  collectMorphologyMatchTags(db, entriesById) {
    const definitionsById = new Map();
    for (const { entryId, tag } of db.prepare(`
      SELECT tags.entry_id AS entryId, tags.tag
      FROM entry_tags tags JOIN entries entry ON entry.id = tags.entry_id
      WHERE entry.morphology_mode = 'auto'
      ORDER BY tags.entry_id ASC, tags.tag ASC
    `).iterate()) {
      entriesById.get(entryId).tags.push(tag);
    }
    for (const { entryId, definitionId, tag } of db.prepare(`
      SELECT d.entry_id AS entryId, d.id AS definitionId, tags.tag
      FROM definitions d JOIN entries entry ON entry.id = d.entry_id
      LEFT JOIN definition_tags tags ON tags.definition_id = d.id
      WHERE entry.morphology_mode = 'auto'
      ORDER BY d.entry_id ASC, d.position ASC, d.id ASC, tags.tag ASC
    `).iterate()) {
      if (!definitionsById.has(definitionId)) {
        const definition = { id: definitionId, tags: [] };
        definitionsById.set(definitionId, definition);
        entriesById.get(entryId).definitions.push(definition);
      }
      if (tag !== null) definitionsById.get(definitionId).tags.push(tag);
    }
  }


  // Minimal quality rule input: no notes, etymology descriptions, morphology,
  // corpus, docs or snapshot. Source order matches the public entry DTO.
  qualityInputRecords(id) {
    const db = this.openDictionaryDatabase(id);
    const records = db.prepare(`
      SELECT id, lemma, pronunciation
      FROM entries
      ORDER BY position ASC, id ASC
    `).all().map((row) => ({
      id: row.id,
      lemma: row.lemma,
      pronunciation: row.pronunciation || "",
      tags: [],
      definitions: [],
      sources: [],
    }));
    const recordsById = new Map(records.map((record) => [record.id, record]));
    db.prepare(`
      SELECT entry_id AS entryId, tag
      FROM entry_tags
      ORDER BY entry_id ASC, tag ASC
    `).all().forEach((row) => {
      recordsById.get(row.entryId).tags.push(row.tag);
    });
    const definitionsById = new Map();
    db.prepare(`
      SELECT entry_id AS entryId, id, meaning
      FROM definitions
      ORDER BY entry_id ASC, position ASC
    `).all().forEach((row) => {
      const definition = {
        id: row.id,
        meaning: row.meaning || "",
        tags: [],
      };
      recordsById.get(row.entryId).definitions.push(definition);
      definitionsById.set(row.id, definition);
    });
    db.prepare(`
      SELECT definition_id AS definitionId, tag
      FROM definition_tags
      ORDER BY definition_id ASC, tag ASC
    `).all().forEach((row) => {
      definitionsById.get(row.definitionId).tags.push(row.tag);
    });
    db.prepare(`
      SELECT entry_id AS entryId, target_entry_id AS targetEntryId, source_text AS sourceText
      FROM entry_sources
      ORDER BY entry_id ASC, target_entry_id IS NULL, position ASC
    `).all().forEach((row) => {
      recordsById.get(row.entryId).sources.push({ entryId: row.targetEntryId || "", text: row.sourceText });
    });
    return records;
  }

  // The only dictionary data quality rules read besides the records.
  qualityInputSettings(id) {
    return { tagRegistry: this.baseDictionarySnapshot(id, []).tagRegistry };
  }

  orderedAnalysisFeatureEntryIds(id, candidateIds, query) {
    const db = this.openDictionaryDatabase(id);
    const candidates = candidateIds instanceof Set ? candidateIds : new Set(candidateIds || []);
    if (!candidates.size) {
      return {
        orderedIds: [],
        searchSummary: querySearchText(query)
          ? this.entrySearchSummary(query, [], 0)
          : null,
      };
    }
    if (querySearchText(query)) {
      const matches = this.entrySearchProjectionMatches(db, query);
      const rows = matches.rows.filter((row) => candidates.has(row.id));
      const orderedIds = [...new Set(rows.map((row) => row.id))];
      return {
        orderedIds,
        searchSummary: this.entrySearchSummary(query, rows, orderedIds.length),
      };
    }
    const orderedIds = db.prepare(`
          SELECT e.id
          FROM entries e
          ORDER BY ${sqlOrderClause(query.sort, "e")}
        `).all().map((row) => row.id).filter((entryId) => candidates.has(entryId));
    return { orderedIds, searchSummary: null };
  }

  analysisFeatureEntrySummaries(id, entryIds, query, dictionary = this.dictionaryQueryContext(id)) {
    const db = this.openDictionaryDatabase(id);
    const rows = this.entryRowsByIds(db, entryIds);
    const summaries = this.entrySummariesFromRows(db, rows, dictionary);
    if (!querySearchText(query)) {
      return summaries;
    }
    const hitsByEntry = this.entrySearchHitsFromDatabase(db, rows.map((row) => row.id), query);
    return summaries.map((entry) => ({
      ...entry,
      searchHits: hitsByEntry.get(entry.id) || [],
    }));
  }

  async currentQuerySession(options) {
    while (true) {
      const session = await this.querySessionCache.getOrCreate(options);
      if (session.cacheGeneration === this.querySessionCache.generation(options.dictionaryId)) {
        return session;
      }
    }
  }

  queryCursorDescriptor(kind, dictionaryId, dictionaryUpdatedAt, query) {
    return createQueryDescriptor({
      kind,
      dictionaryId,
      dictionaryUpdatedAt,
      cacheGeneration: this.querySessionCache.generation(dictionaryId),
      query,
    });
  }

  queryCursorDigest(kind, dictionaryId, dictionaryUpdatedAt, query) {
    return crypto
      .createHash("sha256")
      .update(queryDescriptorKey(this.queryCursorDescriptor(kind, dictionaryId, dictionaryUpdatedAt, query)))
      .digest("base64url");
  }

  prepareQueryCursor(kind, dictionaryId, dictionaryUpdatedAt, query) {
    const cacheGeneration = this.querySessionCache.generation(dictionaryId);
    const descriptorDigest = this.queryCursorDigest(kind, dictionaryId, dictionaryUpdatedAt, query);
    const page = kind === "entries" ? query.page : query;
    query.cursorContext = {
      processEpoch: this.queryProcessEpoch,
      cacheGeneration,
      descriptorDigest,
    };
    if (!page.cursor) {
      if ((page.windowOffset || 0) > 0) {
        throw apiError("A versioned cursor is required for a non-zero query window", 400, "query_cursor_required");
      }
      page.offset = 0;
      return query;
    }

    let payload = null;
    try {
      payload = JSON.parse(Buffer.from(page.cursor, "base64url").toString("utf8"));
    } catch {
      payload = null;
    }
    const offset = Number.parseInt(payload?.offset, 10);
    const staleReason = !payload || payload.version !== 1 || !Number.isSafeInteger(offset) || offset < 0
      ? "invalid"
      : payload.processEpoch !== this.queryProcessEpoch
        ? "process_epoch"
        : Number(payload.cacheGeneration) !== cacheGeneration
          ? "cache_generation"
          : payload.descriptorDigest !== descriptorDigest
            ? "descriptor"
            : "";
    if (staleReason) {
      throw apiError("Query cursor is stale", 409, "query_cursor_stale", { reason: staleReason });
    }
    page.offset = page.windowOffset === null ? offset : page.windowOffset;
    return query;
  }

  encodeQueryCursor(query, offset) {
    if (!query.cursorContext || !(offset >= 0)) {
      return "";
    }
    return Buffer.from(JSON.stringify({
      version: 1,
      processEpoch: query.cursorContext.processEpoch,
      cacheGeneration: query.cursorContext.cacheGeneration,
      descriptorDigest: query.cursorContext.descriptorDigest,
      offset,
    }), "utf8").toString("base64url");
  }

  dictionarySummaryFromDatabase(db) {
    const row = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM entries) AS entryCount,
        (SELECT COUNT(DISTINCT entry_id) FROM entry_sources) AS derivedCount
    `).get();
    // Sources reference entries with ON DELETE CASCADE, so derived entries are a subset.
    return {
      entryCount: row.entryCount,
      rootCount: row.entryCount - row.derivedCount,
    };
  }

  async updateMetadata(id, metadata) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, []);
    const now = new Date().toISOString();
    const normalized = this.normalizeDictionary({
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
      createdAt: baseDictionary.createdAt || "",
      updatedAt: now,
    };
  }

  async updateSettings(id, settings) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
    const now = new Date().toISOString();
    const normalized = this.normalizeDictionaryForRuntimeSave({
      ...baseDictionary,
      settings: mergeOtherSettings(baseDictionary.settings, settings),
      updatedAt: now,
    });
    const rebuildSearchProjections = searchNormalizationSettingsKey(baseDictionary.settings)
      !== searchNormalizationSettingsKey(normalized.settings);
    db.exec("BEGIN IMMEDIATE");
    try {
      this.writeModuleBlob(db, "settings", normalized.settings, now);
      if (rebuildSearchProjections) {
        this.rebuildEntrySearchProjection(db, { ...baseDictionary, settings: normalized.settings });
        this.rebuildEntryMorphologySearchProjection(db, { ...baseDictionary, settings: normalized.settings });
        this.rebuildCorpusSearchText(db, normalized.settings);
      }
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
      this.invalidateQuerySessions(id);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return {
      id,
      updatedAt: now,
      settings: normalized.settings,
    };
  }

  async updateIpaSettings(id, ipa, ipaKeyboard) {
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
    db.exec("BEGIN IMMEDIATE");
    try {
      this.writeModuleBlob(db, "settings", normalized.settings, now);
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
      this.invalidateQuerySessions(id);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return {
      id,
      updatedAt: now,
      settings: normalized.settings,
    };
  }

  async saveDocs(id, docs) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, []);
    const now = new Date().toISOString();
    const normalized = this.normalizeDictionaryForRuntimeSave({
      ...baseDictionary,
      docs,
      updatedAt: now,
    });
    db.exec("BEGIN IMMEDIATE");
    try {
      this.writeModuleBlob(db, "docs", normalized.docs, now);
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
      this.invalidateQuerySessions(id);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return {
      id,
      updatedAt: now,
      docs: normalized.docs,
    };
  }

  async saveMorphology(id, morphology, {
    confirmReferenceRemoval = false, confirmedReferences, coordinateMappings = [],
  } = {}) {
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
    let saved;
    db.exec("BEGIN IMMEDIATE");
    try {
      const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
      const next = normalizeMorphologyInput(morphology, { previous: baseDictionary.morphology });
      const plan = planMorphologyWrite(baseDictionary.morphology, next, { coordinateMappings });
      if (!plan.hasStorageChanges) {
        db.exec("COMMIT");
        return { id, updatedAt: baseDictionary.updatedAt, morphology: baseDictionary.morphology };
      }
      const references = this.morphologyReferenceChanges(db, plan.references);
      // A confirmation only covers the summary the user saw; any other removal asks again.
      if (references.details.referenceCount && (!confirmReferenceRemoval
        || morphologyReferenceSummaryKey(references.details) !== confirmedSummaryKey)) {
        throw apiError("Morphology templates are still referenced by entries", 409, "morphology_references_in_use", references.details);
      }
      const timestamp = coordinateMappings.reduce((time, { expectedUpdatedAt }) =>
        Math.max(time, (Date.parse(expectedUpdatedAt) || 0) + 1), Date.now());
      const now = new Date(timestamp).toISOString();
      const projection = this.morphologyProjectionEntryChanges(db, plan);
      const dictionary = { ...baseDictionary, morphology: next };
      this.removeMorphologyReferences(db, references);
      if (plan.blobChanged) this.writeModuleBlob(db, "morphology", morphologyModuleBlob(next), now);
      this.writeMorphologyPlan(db, plan, now);
      this.restoreMorphologyReferences(db, references, dictionary);
      this.writeEntryMorphologySearchProjections(db, projection.rebuild, dictionary);
      this.reorderEntryMorphologySearchProjections(db, projection.reorder, next);
      this.touchDictionary(db, id, now);
      saved = { id, updatedAt: now, morphology: this.morphologyFromDatabase(db, morphologyModuleBlob(next)) };
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    return saved;
  }

  // Read-only: how saving `assignment` (slots, table IDs and match rules) would change the
  // automatic tables of each automatic-mode entry, compared with the saved template.
  async previewMorphologyAssignment(id, assignment) {
    await this.requireDictionary(id);
    const draft = normalizeMorphologyAssignmentInput(assignment);
    const db = this.openDictionaryDatabase(id);
    const saved = { slots: this.morphologyTemplateSlotsFromDatabase(db, { includeContents: false }) };
    const before = createMorphologyResolver(saved);
    const after = createMorphologyResolver(draft);
    const gained = new Map();
    const lost = new Map();
    const samples = [];
    let changedEntryCount = 0;
    for (const group of this.morphologyMatchGroups(db, id)) {
      const beforeIds = before.resolveAutomaticTables(group.contexts).tableIds;
      const afterIds = after.resolveAutomaticTables(group.contexts).tableIds;
      const gainedTableIds = afterIds.filter((tableId) => !beforeIds.includes(tableId));
      const lostTableIds = beforeIds.filter((tableId) => !afterIds.includes(tableId));
      if (!gainedTableIds.length && !lostTableIds.length) continue;
      changedEntryCount += group.entryCount;
      gainedTableIds.forEach((tableId) => gained.set(tableId, (gained.get(tableId) || 0) + group.entryCount));
      lostTableIds.forEach((tableId) => lost.set(tableId, (lost.get(tableId) || 0) + group.entryCount));
      group.sample.forEach(([order, entryId]) => samples.push({ order, entryId, gainedTableIds, lostTableIds }));
    }
    // Each group keeps its first entries, so the first changed entries overall are among them.
    samples.sort((left, right) => left.order - right.order);
    const sampled = samples.slice(0, MORPHOLOGY_PREVIEW_SAMPLE_LIMIT);
    const lemmas = new Map(sampled.length ? db.prepare(`
      SELECT id, lemma FROM entries WHERE id IN (${sqlPlaceholders(sampled)})
    `).all(...sampled.map(({ entryId }) => entryId)).map(({ id: entryId, lemma }) => [entryId, lemma]) : []);
    const tableCounts = (counts, morphology) => morphology.slots.flatMap((slot) => slot.tables)
      .filter((table) => counts.has(table.id))
      .map((table) => ({ tableId: table.id, entryCount: counts.get(table.id) }));
    return {
      changedEntryCount,
      gainedByTable: tableCounts(gained, draft),
      lostByTable: tableCounts(lost, saved),
      sampleEntries: sampled.map(({ entryId, gainedTableIds, lostTableIds }) => ({
        entryId, lemma: lemmas.get(entryId), gainedTableIds, lostTableIds,
      })),
    };
  }

  // Automatic-mode entries grouped by their match contexts: resolution depends only on the set
  // of context tag lists, and dictionaries have far fewer distinct sets than entries. Each group
  // keeps its first entries in entry order as `[order, entryId]`. Cleared with query sessions.
  morphologyMatchGroups(db, id) {
    const key = String(id);
    if (this.morphologyMatchGroupCache.has(key)) return this.morphologyMatchGroupCache.get(key);
    const groups = new Map();
    this.automaticMorphologyEntryInputs(db).forEach((entry, order) => {
      const contexts = new Map(morphologyMatchContexts(entry).map(({ tags }) => {
        const sorted = [...tags].sort();
        return [JSON.stringify(sorted), sorted];
      }));
      const groupKey = JSON.stringify([...contexts.keys()].sort());
      let group = groups.get(groupKey);
      if (!group) {
        group = { contexts: [...contexts.values()].map((tags) => ({ definitionId: null, tags })), entryCount: 0, sample: [] };
        groups.set(groupKey, group);
      }
      group.entryCount += 1;
      if (group.sample.length < MORPHOLOGY_PREVIEW_SAMPLE_LIMIT) group.sample.push([order, entry.id]);
    });
    const result = [...groups.values()];
    this.morphologyMatchGroupCache.set(key, result);
    return result;
  }

  corpusItemRow(db, itemId) {
    return db.prepare(`
      SELECT ci.id, ci.name, ci.group_name AS groupName, ci.content, ci.position,
        ci.created_at AS createdAt, ci.updated_at AS updatedAt,
        ${CORPUS_ITEM_LINK_COUNT_SQL} AS linkCount
      FROM corpus_items ci
      WHERE ci.id = ?
    `).get(itemId);
  }

  requireCorpusItemRow(db, itemId) {
    const row = this.corpusItemRow(db, itemId);
    if (!row) {
      throw apiError("Corpus item not found", 404, "corpus_item_not_found");
    }
    return row;
  }

  nextCorpusPosition(db, group) {
    return db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS position FROM corpus_items WHERE group_name = ?").get(group).position;
  }

  corpusSearchNormalizer(id) {
    return searchSettingsQueryOptions(this.baseDictionarySnapshot(id, []).settings?.search).normalizeText;
  }

  rebuildCorpusSearchText(db, settings) {
    const normalizeSearchText = searchSettingsQueryOptions(settings?.search).normalizeText;
    const update = db.prepare("UPDATE corpus_items SET normalized_text = ? WHERE id = ?");
    db.prepare("SELECT id, name, group_name AS groupName, content FROM corpus_items").all().forEach((row) => {
      update.run(corpusItemNormalizedText({ name: row.name, group: row.groupName, content: row.content }, normalizeSearchText), row.id);
    });
  }

  // Linked entries show the item text in their examples search values.
  rewriteLinkedEntrySearch(db, id, itemId) {
    const context = this.baseDictionarySnapshot(id, []);
    db.prepare("SELECT DISTINCT entry_id AS entryId FROM definition_examples WHERE item_id = ?").all(itemId)
      .forEach(({ entryId }) => this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, entryId), context));
  }

  // Every write takes the group's highest position plus one (or, after an
  // anchor, shifts the rows behind it by one), so positions within a group
  // never repeat; moves rely on that to shift rows by one without collisions.
  insertCorpusItem(db, item, normalizeSearchText, position = this.nextCorpusPosition(db, item.group)) {
    db.prepare(`
      INSERT INTO corpus_items(id, name, content, group_name, position, normalized_text, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      item.id,
      item.name,
      item.content,
      item.group,
      position,
      corpusItemNormalizedText(item, normalizeSearchText),
      item.createdAt,
      item.updatedAt,
    );
  }

  // Windows of corpus items in list order: named groups by name, then the
  // ungrouped items. `group` narrows to one group, '' being ungrouped.
  async queryCorpusItems(id, { q = "", group, offset = 0, limit = 100 } = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const clauses = [];
    const params = [];
    const normalizedQuery = q ? this.corpusSearchNormalizer(id)(q) : "";
    if (normalizedQuery) {
      clauses.push("instr(ci.normalized_text, ?) > 0");
      params.push(normalizedQuery);
    }
    if (group !== undefined) {
      clauses.push("ci.group_name = ?");
      params.push(group);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const total = db.prepare(`SELECT COUNT(*) AS total FROM corpus_items ci ${where}`).get(...params).total;
    const rows = db.prepare(`
      SELECT ci.id, ci.name, ci.group_name AS groupName, ci.content,
        ci.created_at AS createdAt, ci.updated_at AS updatedAt,
        ${CORPUS_ITEM_LINK_COUNT_SQL} AS linkCount
      FROM corpus_items ci
      ${where}
      ORDER BY ${CORPUS_ITEM_ORDER_SQL}
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    return {
      items: rows.map(corpusItemDto),
      pageInfo: {
        total,
        limit,
        windowOffset: offset,
        hasMore: offset + rows.length < total,
      },
    };
  }

  async getCorpusGroups(id) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    return {
      groups: db.prepare(`
        SELECT group_name AS name, COUNT(*) AS count
        FROM corpus_items
        GROUP BY group_name
        ORDER BY (group_name = '') ASC, group_name ASC
      `).all().map(({ name, count }) => ({ name, count })),
    };
  }

  // Where an item sits in its group, so the list can open that window.
  async getCorpusItem(id, itemId) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const row = this.requireCorpusItemRow(db, itemId);
    return { item: corpusItemDto(row), location: { group: row.groupName, index: this.corpusItemIndex(db, row) } };
  }

  corpusItemIndex(db, row) {
    return db.prepare(`
      SELECT COUNT(*) AS count FROM corpus_items
      WHERE group_name = ? AND (position < ? OR (position = ? AND id < ?))
    `).get(row.groupName, row.position, row.position, row.id).count;
  }

  async getCorpusItemLinks(id, itemId) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    this.requireCorpusItemRow(db, itemId);
    return { links: this.corpusItemLinksFromDatabase(db, itemId) };
  }

  // Each link carries its definition's own parts of speech, in registry order.
  corpusItemLinksFromDatabase(db, itemId) {
    const partsByDefinition = new Map();
    db.prepare(`
      SELECT de.definition_id AS definitionId, tags.tag
      FROM definition_examples de
      JOIN definition_tags tags ON tags.definition_id = de.definition_id
      JOIN tag_registry registry ON registry.tag = tags.tag
      WHERE de.item_id = ? AND registry.part_of_speech = 1
      ORDER BY registry.position ASC
    `).all(itemId).forEach(({ definitionId, tag }) => {
      if (!partsByDefinition.has(definitionId)) {
        partsByDefinition.set(definitionId, []);
      }
      partsByDefinition.get(definitionId).push(tag);
    });
    return db.prepare(`
      SELECT e.id AS entryId, e.lemma, d.id AS definitionId, d.position AS definitionPosition, d.meaning
      FROM definition_examples de
      JOIN definitions d ON d.id = de.definition_id
      JOIN entries e ON e.id = de.entry_id
      WHERE de.item_id = ?
      ORDER BY e.sort_key ASC, e.id ASC, d.position ASC
    `).all(itemId).map((row) => ({
      ...row,
      meaning: row.meaning || "",
      parts: partsByDefinition.get(row.definitionId) || [],
    }));
  }

  // An anchor in the same group places the item right after it; an anchor that
  // was deleted or sits in another group (the draft's group may have changed
  // before its first save) leaves the item at the end of its group.
  async createCorpusItem(id, item = {}, { afterItemId = "" } = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    const nextItem = normalizeCorpusItem({ ...item, id: "", createdAt: now, updatedAt: now });
    db.exec("BEGIN IMMEDIATE");
    try {
      const anchor = afterItemId ? this.corpusItemRow(db, afterItemId) : null;
      let position;
      if (anchor && anchor.groupName === nextItem.group) {
        db.prepare("UPDATE corpus_items SET position = position + 1 WHERE group_name = ? AND position > ?")
          .run(anchor.groupName, anchor.position);
        position = anchor.position + 1;
      }
      this.insertCorpusItem(db, nextItem, this.corpusSearchNormalizer(id), position);
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, item: corpusItemDto(this.corpusItemRow(db, nextItem.id)) };
  }

  async saveCorpusItem(id, itemId, item = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const existing = this.requireCorpusItemRow(db, itemId);
    const now = new Date().toISOString();
    const nextItem = normalizeCorpusItem({ ...item, id: itemId, createdAt: existing.createdAt, updatedAt: now });
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`
        UPDATE corpus_items
        SET name = ?, content = ?, group_name = ?, position = ?, normalized_text = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextItem.name,
        nextItem.content,
        nextItem.group,
        nextItem.group === existing.groupName ? existing.position : this.nextCorpusPosition(db, nextItem.group),
        corpusItemNormalizedText(nextItem, this.corpusSearchNormalizer(id)),
        now,
        itemId,
      );
      if (nextItem.content !== existing.content) {
        this.rewriteLinkedEntrySearch(db, id, itemId);
      }
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, item: corpusItemDto(this.corpusItemRow(db, itemId)) };
  }

  // Moves an item before or after another item of its group. Only the rows it
  // passes shift by one, so moving to a neighbour writes two rows. The item's
  // own updatedAt stays: its content did not change.
  async moveCorpusItem(id, itemId, { beforeItemId, afterItemId }) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    let location;
    db.exec("BEGIN IMMEDIATE");
    try {
      const item = this.requireCorpusItemRow(db, itemId);
      const targetId = beforeItemId ?? afterItemId;
      const invalidMove = (reason) => apiError("Invalid corpus move", 400, "invalid_corpus_move", { reason });
      if (targetId === itemId) {
        throw invalidMove("same_item");
      }
      const target = this.corpusItemRow(db, targetId);
      if (!target) {
        throw invalidMove("target_not_found");
      }
      if (target.groupName !== item.groupName) {
        throw invalidMove("different_group");
      }
      const neighbour = (position, later) => db.prepare(`
        SELECT id, position FROM corpus_items
        WHERE group_name = ? AND position ${later ? ">" : "<"} ?
        ORDER BY position ${later ? "ASC" : "DESC"}
        LIMIT 1
      `).get(item.groupName, position);
      const p = item.position;
      // Moving later, the item ends up right after `last`; moving earlier,
      // right before `first`. Either may turn out to be the item itself.
      const last = target.position > p
        ? (beforeItemId !== undefined ? neighbour(target.position, false) : target)
        : null;
      const first = target.position < p
        ? (afterItemId !== undefined ? neighbour(target.position, true) : target)
        : null;
      const setPosition = db.prepare("UPDATE corpus_items SET position = ? WHERE id = ?");
      if (last && last.id !== itemId) {
        db.prepare("UPDATE corpus_items SET position = position - 1 WHERE group_name = ? AND position > ? AND position <= ?")
          .run(item.groupName, p, last.position);
        setPosition.run(last.position, itemId);
      } else if (first && first.id !== itemId) {
        db.prepare("UPDATE corpus_items SET position = position + 1 WHERE group_name = ? AND position >= ? AND position < ?")
          .run(item.groupName, first.position, p);
        setPosition.run(first.position, itemId);
      }
      location = { group: item.groupName, index: this.corpusItemIndex(db, this.corpusItemRow(db, itemId)) };
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, location };
  }

  // Renames a group, or merges it into an existing one (the empty name being
  // the ungrouped items) behind that group's last item, in its own order.
  // `merge` is what the user confirmed; if the target's state changed since,
  // nothing is written and the conflict reports the current state.
  async renameCorpusGroup(id, { from, to, merge }) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    const count = (name) => db.prepare("SELECT COUNT(*) AS count FROM corpus_items WHERE group_name = ?").get(name).count;
    let movedCount;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!count(from)) {
        throw apiError("Corpus group not found", 404, "corpus_group_not_found");
      }
      const targetCount = count(to);
      if ((targetCount > 0) !== merge) {
        throw apiError("Corpus group rename target changed", 409, "corpus_group_rename_conflict", {
          merge: targetCount > 0,
          count: targetCount,
        });
      }
      const rows = db.prepare(`
        SELECT id, name, content FROM corpus_items WHERE group_name = ? ORDER BY position ASC, id ASC
      `).all(from);
      const base = targetCount ? this.nextCorpusPosition(db, to) : null;
      const normalizeSearchText = this.corpusSearchNormalizer(id);
      const update = db.prepare(`
        UPDATE corpus_items
        SET group_name = ?, position = COALESCE(?, position), normalized_text = ?, updated_at = ?
        WHERE id = ?
      `);
      rows.forEach((row, index) => {
        update.run(
          to,
          base === null ? null : base + index,
          corpusItemNormalizedText({ name: row.name, group: to, content: row.content }, normalizeSearchText),
          now,
          row.id,
        );
      });
      movedCount = rows.length;
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    return { id, updatedAt: now, group: { name: to, count: count(to) }, movedCount };
  }

  // The whole group as ExPex, read on the server because the page only holds
  // the windows near what is shown.
  async corpusGroupExpex(id, group) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const rows = db.prepare("SELECT id, content FROM corpus_items WHERE group_name = ? ORDER BY position ASC, id ASC").all(group);
    if (!rows.length) {
      throw apiError("Corpus group not found", 404, "corpus_group_not_found");
    }
    return glossGroupToExpex(rows);
  }

  // A linked item is only deleted with `unlink`, which removes the links from
  // the definitions first; the foreign key keeps links from dangling.
  async deleteCorpusItem(id, itemId, { unlink = false } = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    this.requireCorpusItemRow(db, itemId);
    const links = this.corpusItemLinksFromDatabase(db, itemId);
    if (links.length && !unlink) {
      throw apiError("Corpus item is linked from definitions", 409, "corpus_item_linked", { links });
    }
    const now = new Date().toISOString();
    const entryIds = [...new Set(links.map((link) => link.entryId))];
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM definition_examples WHERE item_id = ?").run(itemId);
      const touchEntry = db.prepare("UPDATE entries SET updated_at = ? WHERE id = ?");
      const context = this.baseDictionarySnapshot(id, []);
      entryIds.forEach((entryId) => {
        touchEntry.run(now, entryId);
        this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, entryId), context);
      });
      db.prepare("DELETE FROM corpus_items WHERE id = ?").run(itemId);
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    if (entryIds.length) {
      this.refreshRootTopologyEntryRecords(id, db, entryIds);
    }
    return { id, updatedAt: now, entryIds };
  }

  // Removes one definition's link; the definition and the item stay. The entry
  // changes like on an entry save: its updatedAt and search values.
  async unlinkCorpusItem(id, itemId, definitionId) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const now = new Date().toISOString();
    let entryId;
    db.exec("BEGIN IMMEDIATE");
    try {
      this.requireCorpusItemRow(db, itemId);
      entryId = db.prepare("SELECT entry_id AS entryId FROM definition_examples WHERE item_id = ? AND definition_id = ?")
        .get(itemId, definitionId)?.entryId;
      if (!entryId) {
        throw apiError("Corpus link not found", 404, "corpus_link_not_found");
      }
      db.prepare("DELETE FROM definition_examples WHERE item_id = ? AND definition_id = ?").run(itemId, definitionId);
      db.prepare("UPDATE entries SET updated_at = ? WHERE id = ?").run(now, entryId);
      this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, entryId), this.baseDictionarySnapshot(id, []));
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    this.refreshRootTopologyEntryRecords(id, db, [entryId]);
    return { id, updatedAt: now, entryId, links: this.corpusItemLinksFromDatabase(db, itemId) };
  }

  // Every item, for the corpus quality rules.
  corpusQualityInput(id) {
    const db = this.openDictionaryDatabase(id);
    return db.prepare(`
      SELECT ci.id, ci.name, ci.group_name AS groupName, ci.content
      FROM corpus_items ci
      ORDER BY ${CORPUS_ITEM_ORDER_SQL}
    `).all().map((row) => ({ id: row.id, name: row.name, group: row.groupName, content: row.content }));
  }

  // Saved examples must point at existing items; new examples written in the
  // entry editor become ungrouped items inside the entry save.
  resolveDefinitionExamples(db, id, entry, now) {
    const referencedIds = [...new Set(entry.definitions.flatMap((definition) => (
      definition.examples.filter((example) => example.itemId).map((example) => example.itemId)
    )))];
    const existingIds = new Set();
    chunkArray(referencedIds).forEach((chunk) => {
      db.prepare(`SELECT id FROM corpus_items WHERE id IN (${sqlPlaceholders(chunk)})`).all(...chunk)
        .forEach((row) => existingIds.add(row.id));
    });
    const missingIds = referencedIds.filter((itemId) => !existingIds.has(itemId));
    if (missingIds.length) {
      throw apiError("Examples reference missing corpus items", 400, "corpus_item_not_found", { itemIds: missingIds });
    }
    let normalizeSearchText = null;
    entry.definitions.forEach((definition) => {
      definition.examples = definition.examples.map((example) => {
        if (example.itemId) {
          return example;
        }
        normalizeSearchText ||= this.corpusSearchNormalizer(id);
        const item = normalizeCorpusItem({ content: example.content, createdAt: now, updatedAt: now });
        this.insertCorpusItem(db, item, normalizeSearchText);
        return { itemId: item.id, content: item.content };
      });
    });
  }

  // Search values need the text of linked items, which saved entries only
  // reference by ID.
  withExampleContents(db, entry) {
    const itemIds = [...new Set(entry.definitions.flatMap((definition) => definition.examples.map((example) => example.itemId)))];
    if (!itemIds.length) {
      return entry;
    }
    const contents = new Map();
    chunkArray(itemIds).forEach((chunk) => {
      db.prepare(`SELECT id, content FROM corpus_items WHERE id IN (${sqlPlaceholders(chunk)})`).all(...chunk)
        .forEach((row) => contents.set(row.id, row.content));
    });
    return {
      ...entry,
      definitions: entry.definitions.map((definition) => ({
        ...definition,
        examples: definition.examples.map((example) => ({ itemId: example.itemId, content: contents.get(example.itemId) })),
      })),
    };
  }

  async createDictionary(dictionary) {
    return this.importDictionarySnapshot({
      ...dictionary,
      id: reserveDictionaryId(dictionary.id),
    }, { overwrite: false });
  }

  async importDictionary(dictionary, { overwrite = false, regenerateId = false } = {}) {
    return this.importDictionarySnapshot({
      ...dictionary,
      id: reserveDictionaryId(regenerateId ? "" : dictionary.id),
    }, { overwrite: !regenerateId && overwrite });
  }

  async exportDictionary(id) {
    const index = await this.readIndex();
    const dictionaryId = id || index.activeDictionaryId;
    if (!dictionaryId || !index.dictionaryIds.includes(dictionaryId)) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    return this.exportDictionarySnapshot(dictionaryId);
  }

  entryQueryWhereClauses(db, dictionary, query) {
    const clauses = [];
    const params = [];
    const filter = query.filter;

    // Tag conditions read the entry's effective tags: entry tags and definition
    // tags. Each helper pushes its parameters as it builds its SQL, so clauses
    // must be built in the order they are pushed.
    const hasAnyTagSql = (tags) => {
      params.push(...tags, ...tags);
      return `e.id IN (
        SELECT entry_id FROM entry_tags WHERE tag IN (${sqlPlaceholders(tags)})
        UNION ALL
        SELECT entry_id FROM definition_tags WHERE tag IN (${sqlPlaceholders(tags)})
      )`;
    };
    const hasAllTagsSql = (tags) => {
      params.push(...tags, ...tags, tags.length);
      return `e.id IN (
        SELECT entry_id
        FROM (${effectiveTagRowsSql(`tag IN (${sqlPlaceholders(tags)})`)})
        GROUP BY entry_id
        HAVING COUNT(*) = ?
      )`;
    };
    // `operator` is "IN" (has none of `tags`) or "NOT IN" (has nothing but `tags`).
    const hasNoTagSql = (operator, tags) => {
      params.push(...tags, ...tags);
      return ["entry_tags", "definition_tags"].map((table) => `NOT EXISTS (
        SELECT 1 FROM ${table} scoped
        WHERE scoped.entry_id = e.id
          AND scoped.tag ${operator} (${sqlPlaceholders(tags)})
      )`).join(" AND ");
    };
    const countSql = (tags = null) => {
      const scope = tags ? ` AND tag IN (${sqlPlaceholders(tags)})` : "";
      params.push(...(tags || []), ...(tags || []));
      return `((SELECT COUNT(*) FROM entry_tags WHERE entry_id = e.id${scope})
        + (SELECT COUNT(*) FROM (${definitionOnlyTagRowsSql(`entry_id = e.id${scope}`)})))`;
    };
    const rangeSql = (sql, range) => {
      if (range.max !== null) {
        params.push(range.min, range.max);
        return `${sql} BETWEEN ? AND ?`;
      }
      params.push(range.min);
      return `${sql} >= ?`;
    };
    const configuredParts = this.configuredPartValues(dictionary);

    if (filter.part) {
      if (filter.part === NO_PART_FILTER_VALUE) {
        if (configuredParts.length) {
          clauses.push(`NOT (${hasAnyTagSql(configuredParts)})`);
        }
      } else if (!configuredParts.includes(filter.part)) {
        clauses.push("0 = 1");
      } else {
        clauses.push(hasAnyTagSql([filter.part]));
      }
    }

    if (filter.partCount) {
      clauses.push(configuredParts.length
        ? rangeSql(countSql(configuredParts), filter.partCount)
        : rangeSql("0", filter.partCount));
    }

    if (filter.partSet.length) {
      if (filter.partSet.some((part) => !configuredParts.includes(part))) {
        clauses.push("0 = 1");
      } else {
        clauses.push(hasAllTagsSql(filter.partSet));
        const otherParts = configuredParts.filter((part) => !filter.partSet.includes(part));
        if (otherParts.length) {
          clauses.push(hasNoTagSql("IN", otherParts));
        }
      }
    }

    if (filter.tags.values.length) {
      const tags = filter.tags.values.map(normalizeStructuralKey).filter(Boolean);
      if (filter.tags.mode === "all" || filter.tags.mode === "exact") {
        clauses.push(hasAllTagsSql(tags));
        if (filter.tags.mode === "exact") {
          clauses.push(hasNoTagSql("NOT IN", tags));
        }
      } else if (tags.length) {
        clauses.push(hasAnyTagSql(tags));
      }
    }

    const presenceSql = {
      definition: `EXISTS (
        SELECT 1 FROM definitions presence_definitions
        WHERE presence_definitions.entry_id = e.id
          AND COALESCE(presence_definitions.meaning, '') <> ''
      )`,
      example: `EXISTS (
        SELECT 1 FROM definition_examples presence_examples
        WHERE presence_examples.entry_id = e.id
      )`,
      entryNote: "COALESCE(e.notes, '') <> ''",
      source: `EXISTS (
        SELECT 1 FROM entry_sources presence_sources
        WHERE presence_sources.entry_id = e.id
      )`,
      derivedEntries: `EXISTS (
        SELECT 1 FROM entry_sources presence_derived
        WHERE presence_derived.target_entry_id = e.id
      )`,
      ipa: "COALESCE(e.pronunciation, '') <> ''",
      tag: `(EXISTS (
        SELECT 1 FROM entry_tags presence_tags
        WHERE presence_tags.entry_id = e.id
      ) OR EXISTS (
        SELECT 1 FROM definition_tags presence_definition_tags
        WHERE presence_definition_tags.entry_id = e.id
      ))`,
    };
    filter.presence.forEach(({ field, present }) => {
      const condition = presenceSql[field];
      clauses.push(present ? condition : `NOT (${condition})`);
    });

    if (filter.sourceCount) {
      const countSql = `(SELECT COUNT(*) FROM entry_sources source_count WHERE source_count.entry_id = e.id)`;
      if (filter.sourceCount.max !== null) {
        clauses.push(`${countSql} BETWEEN ? AND ?`);
        params.push(filter.sourceCount.min, filter.sourceCount.max);
      } else {
        clauses.push(`${countSql} >= ?`);
        params.push(filter.sourceCount.min);
      }
    }

    if (filter.tagCount) {
      clauses.push(rangeSql(countSql(), filter.tagCount));
    }

    filter.activityDays.forEach(({ field, day }) => {
      const column = field === "created" ? "e.created_at" : "e.updated_at";
      const dayStart = `${day}T00:00:00.000Z`;
      const nextDayStart = new Date(Date.parse(dayStart) + 24 * 60 * 60 * 1000).toISOString();
      clauses.push(`${column} >= ? AND ${column} < ?`);
      params.push(dayStart, nextDayStart);
    });

    if (filter.orthography) {
      clauses.push(`${SQLITE_ORTHOGRAPHY_MATCH_FUNCTION}(e.lemma, ?, ?) = 1`);
      params.push(filter.orthography.category, filter.orthography.value);
    }

    return { clauses, params };
  }

  entrySummariesFromRows(db, rows = [], dictionary = {}) {
    if (!rows.length) {
      return [];
    }
    const ids = rows.map((row) => row.id).filter(Boolean);
    const definitionsByEntry = new Map();
    const tagsByEntry = new Map();
    const collectRows = (sql, handleRow) => {
      chunkArray(ids).forEach((chunk) => {
        db.prepare(sql(sqlPlaceholders(chunk))).all(...chunk).forEach(handleRow);
      });
    };

    const definitionsById = new Map();
    collectRows((placeholders) => `
      SELECT id, entry_id AS entryId, position, meaning
      FROM definitions
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, position ASC
    `, (row) => {
      if (!definitionsByEntry.has(row.entryId)) {
        definitionsByEntry.set(row.entryId, []);
      }
      const definition = {
        id: row.id,
        position: row.position,
        meaning: row.meaning || "",
        tags: [],
      };
      definitionsByEntry.get(row.entryId).push(definition);
      definitionsById.set(row.id, definition);
    });
    collectRows((placeholders) => DEFINITION_TAGS_BY_ENTRY_SQL(placeholders), (row) => {
      definitionsById.get(row.definitionId).tags.push(row.tag);
    });
    collectRows((placeholders) => `
      SELECT entry_id AS entryId, tag
      FROM entry_tags
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, tag ASC
    `, (row) => {
      if (!tagsByEntry.has(row.entryId)) {
        tagsByEntry.set(row.entryId, []);
      }
      if (row.tag) {
        tagsByEntry.get(row.entryId).push(row.tag);
      }
    });

    return rows.map((row) => entrySummary({
      ...row,
      tags: tagsByEntry.get(row.id) || [],
      definitions: definitionsByEntry.get(row.id) || [],
    }, dictionary));
  }

  entryRowsByIds(db, entryIds = []) {
    const uniqueIds = [...new Set(entryIds.filter(Boolean))];
    if (!uniqueIds.length) {
      return [];
    }
    const rowsById = new Map();
    chunkArray(uniqueIds).forEach((entryIdChunk) => {
      db.prepare(`
        SELECT ${entrySelectColumns("e")}
        FROM entries e
        WHERE e.id IN (${sqlPlaceholders(entryIdChunk)})
      `).all(...entryIdChunk).forEach((row) => rowsById.set(row.id, row));
    });
    return entryIds.map((entryId) => rowsById.get(entryId)).filter(Boolean);
  }

  entriesFromRows(db, rows = []) {
    if (!rows.length) {
      return [];
    }
    const ids = rows.map((row) => row.id).filter(Boolean);
    const definitionsByEntry = new Map();
    const tagsByEntry = new Map();
    const sourcesByEntry = new Map();
    const morphologyByEntry = new Map();
    const morphologyTablesByEntry = new Map();

    const collectRows = (sql, handleRow) => {
      chunkArray(ids).forEach((chunk) => {
        db.prepare(sql(sqlPlaceholders(chunk))).all(...chunk).forEach(handleRow);
      });
    };

    const definitionsById = new Map();
    collectRows((placeholders) => `
      SELECT id, entry_id AS entryId, position, meaning, notes
      FROM definitions
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, position ASC
    `, (row) => {
      if (!definitionsByEntry.has(row.entryId)) {
        definitionsByEntry.set(row.entryId, []);
      }
      const definition = {
        id: row.id,
        meaning: row.meaning || "",
        note: row.notes || "",
        tags: [],
        examples: [],
      };
      definitionsByEntry.get(row.entryId).push(definition);
      definitionsById.set(row.id, definition);
    });
    collectRows((placeholders) => DEFINITION_TAGS_BY_ENTRY_SQL(placeholders), (row) => {
      definitionsById.get(row.definitionId).tags.push(row.tag);
    });
    collectRows((placeholders) => DEFINITION_EXAMPLES_BY_ENTRY_SQL(placeholders), (row) => {
      definitionsById.get(row.definitionId).examples.push({ itemId: row.itemId, content: row.content });
    });

    collectRows((placeholders) => `
      SELECT entry_id AS entryId, tag
      FROM entry_tags
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, tag ASC
    `, (row) => {
      if (!tagsByEntry.has(row.entryId)) {
        tagsByEntry.set(row.entryId, []);
      }
      tagsByEntry.get(row.entryId).push(row.tag);
    });

    collectRows((placeholders) => `
      SELECT entry_id AS entryId, target_entry_id AS targetEntryId, source_text AS sourceText
      FROM entry_sources
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, target_entry_id IS NULL, position ASC
    `, (row) => {
      if (!sourcesByEntry.has(row.entryId)) {
        sourcesByEntry.set(row.entryId, []);
      }
      sourcesByEntry.get(row.entryId).push({ entryId: row.targetEntryId || "", text: row.sourceText });
    });

    collectRows((placeholders) => `
      SELECT entry_id AS entryId, template_table_id AS tableId, notes,
        COALESCE(created_at, '') AS createdAt, COALESCE(updated_at, '') AS updatedAt
      FROM entry_morphology_tables
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, position ASC, template_table_id ASC
    `, (row) => {
      if (!morphologyByEntry.has(row.entryId)) {
        morphologyByEntry.set(row.entryId, []);
        morphologyTablesByEntry.set(row.entryId, new Map());
      }
      const { entryId, ...metadata } = row;
      const table = { ...metadata, overrides: [] };
      morphologyByEntry.get(entryId).push(table);
      morphologyTablesByEntry.get(entryId).set(table.tableId, table);
    });

    collectRows((placeholders) => `
      SELECT entry_id AS entryId, template_table_id AS tableId,
        row_id AS rowId, column_id AS columnId, kind, value
      FROM entry_morphology_cell_overrides
      WHERE entry_id IN (${placeholders})
      ORDER BY entry_id ASC, template_table_id ASC, row_id ASC, column_id ASC
    `, (row) => {
      morphologyTablesByEntry.get(row.entryId).get(row.tableId).overrides.push(morphologyCellFromRow(row));
    });

    return rows.map((row) => {
      return {
        id: row.id,
        lemma: row.lemma,
        pronunciation: row.pronunciation || "",
        tags: (tagsByEntry.get(row.id) || []).filter(Boolean),
        definitions: definitionsByEntry.get(row.id) || [],
        etymology: {
          sources: (sourcesByEntry.get(row.id) || []).filter(Boolean),
          description: row.etymologyDescription || "",
        },
        notes: row.notes || "",
        morphologyMode: row.morphologyMode,
        morphologyTables: morphologyByEntry.get(row.id) || [],
        createdAt: row.createdAt || "",
        updatedAt: row.updatedAt || "",
      };
    });
  }

  entryFromRow(db, row) {
    return row ? this.entriesFromRows(db, [row])[0] || null : null;
  }

  queryEntriesSql(id, query, dictionary = this.dictionaryQueryContext(id), options = {}) {
    const db = this.openDictionaryDatabase(id);
    const { clauses, params } = this.entryQueryWhereClauses(db, dictionary, query);
    const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const total = Number.isSafeInteger(options.total) && options.total >= 0
      ? options.total
      : Number(db.prepare(`SELECT COUNT(*) AS total FROM entries e ${whereSql}`).get(...params)?.total || 0);
    const rows = db.prepare(`
      SELECT ${entrySelectColumns("e")}
      FROM entries e
      ${whereSql}
      ORDER BY ${sqlOrderClause(query.sort, "e")}
      LIMIT ? OFFSET ?
    `).all(...params, query.page.limit, query.page.offset);
    const page = this.entrySummariesFromRows(db, rows, dictionary);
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

  forEachEntrySearchProjectionRecord(db, entryIds, query, callback) {
    const searchFields = querySearchFields(query);
    const fields = searchFields.filter((field) => STATIC_ENTRY_SEARCH_FIELDS.has(field));
    chunkArray(entryIds, 5000).forEach((entryIdChunk) => {
      if (fields.length) {
        db.prepare(`
          SELECT entry_id AS entryId, field, source_type AS sourceType, source_id AS sourceId,
            source_position AS sourcePosition, value_type AS valueType,
            raw_value AS value, normalized_value AS normalizedValue
          FROM entry_search_values
          WHERE entry_id IN (${sqlPlaceholders(entryIdChunk)})
            AND field IN (${sqlPlaceholders(fields)})
          ORDER BY entry_id ASC, field ASC, source_position ASC, value_type ASC
        `).all(...entryIdChunk, ...fields).forEach(callback);
      }
      if (searchFields.includes("morphology")) {
        db.prepare(`
          SELECT entry_id AS entryId, position AS sourcePosition,
            template_table_id AS sourceId, raw_value AS value,
            normalized_value AS normalizedValue
          FROM entry_morphology_search_values
          WHERE entry_id IN (${sqlPlaceholders(entryIdChunk)})
          ORDER BY entry_id ASC, position ASC
        `).all(...entryIdChunk).forEach((row) => callback({
          ...row,
          field: "morphology",
          sourceType: "morphology",
          valueType: "generated",
        }));
      }
    });
  }

  entrySearchProjectionMatchSql(query, structural = { clauses: [], params: [] }, options = {}) {
    const searchText = querySearchText(query);
    const searchFields = querySearchFields(query);
    const fuzzyFields = queryFuzzyFields(query);
    const staticFields = searchFields.filter((field) => STATIC_ENTRY_SEARCH_FIELDS.has(field));
    const fuzzyStaticFields = staticFields.filter((field) => fuzzyFields.includes(field));
    const strictStaticFields = staticFields.filter((field) => !fuzzyFields.includes(field));
    const hasStructuralFilter = structural.clauses.length > 0;
    const matchQueries = [];
    const matchParams = [];
    const select = options.distinct === false ? "SELECT" : "SELECT DISTINCT";

    const staticClauses = [];
    if (fuzzyStaticFields.length) {
      staticClauses.push(`(
        search_value.field IN (${sqlPlaceholders(fuzzyStaticFields)})
        AND ${SQLITE_FUZZY_MATCH_FUNCTION}(search_value.normalized_value, ?) = 1
      )`);
      matchParams.push(...fuzzyStaticFields, searchText);
    }
    if (strictStaticFields.length) {
      staticClauses.push(`(
        search_value.field IN (${sqlPlaceholders(strictStaticFields)})
        AND instr(search_value.normalized_value, ?) > 0
      )`);
      matchParams.push(...strictStaticFields, searchText);
    }
    if (staticClauses.length) {
      matchQueries.push(`
        ${select} search_value.entry_id AS entry_id, search_value.field AS field
        FROM ${hasStructuralFilter ? "candidates CROSS JOIN " : ""}entry_search_values search_value
        WHERE ${hasStructuralFilter ? "search_value.entry_id = candidates.id AND " : ""}(${staticClauses.join(" OR ")})
      `);
    }

    if (searchFields.includes("morphology")) {
      const morphologyMatch = fuzzyFields.includes("morphology")
        ? `${SQLITE_FUZZY_MATCH_FUNCTION}(morphology_search_value.normalized_value, ?) = 1`
        : "instr(morphology_search_value.normalized_value, ?) > 0";
      matchQueries.push(`
        ${select} morphology_search_value.entry_id AS entry_id, 'morphology' AS field
        FROM ${hasStructuralFilter ? "candidates CROSS JOIN " : ""}entry_morphology_search_values morphology_search_value
        WHERE ${hasStructuralFilter ? "morphology_search_value.entry_id = candidates.id AND " : ""}${morphologyMatch}
      `);
      matchParams.push(searchText);
    }

    const candidateCte = hasStructuralFilter
      ? `candidates AS MATERIALIZED (
        SELECT e.id
        FROM entries e
        WHERE ${structural.clauses.join(" AND ")}
      ),`
      : "";
    return {
      candidateCte,
      matchQueries,
      params: [...(hasStructuralFilter ? structural.params : []), ...matchParams],
    };
  }

  entrySearchSummary(query, rows, matchedEntryCount) {
    const counts = new Map();
    querySearchFields(query).forEach((field) => {
      const bit = ENTRY_SEARCH_FIELD_BITS.get(field) || 0;
      counts.set(field, rows.reduce((
        matchingEntryCount,
        row,
      ) => matchingEntryCount + ((row.fieldMask & bit) ? 1 : 0), 0));
    });
    const fuzzyFields = new Set(queryFuzzyFields(query));
    return {
      matchedEntryCount,
      fields: querySearchFields(query).map((field) => ({
        field,
        matching: fuzzyFields.has(field) ? "fuzzy" : "strict",
        entryCount: counts.get(field) || 0,
      })),
    };
  }

  entrySearchProjectionMatches(db, query, options = {}) {
    const structural = options.structural || { clauses: [], params: [] };
    const match = this.entrySearchProjectionMatchSql(query, structural);
    if (!match.matchQueries.length) {
      return {
        rows: [],
        orderedIds: [],
        searchSummary: this.entrySearchSummary(query, [], 0),
      };
    }
    const fieldMaskSql = ENTRY_SEARCH_FIELD_KEYS
      .map((field) => `WHEN '${field}' THEN ${ENTRY_SEARCH_FIELD_BITS.get(field)}`)
      .join(" ");
    const resultSql = options.ordered === false
      ? "SELECT entry_id AS id, field_mask AS fieldMask FROM matched_entries ORDER BY entry_id ASC"
      : `SELECT matched_entries.entry_id AS id, matched_entries.field_mask AS fieldMask
        FROM matched_entries
        JOIN entries e ON e.id = matched_entries.entry_id
        ORDER BY ${sqlOrderClause(query.sort, "e")}`;
    const rows = db.prepare(`
      WITH ${match.candidateCte} matched_values AS (
        ${match.matchQueries.join(" UNION ")}
      ), matched_entries AS (
        SELECT entry_id,
          SUM(CASE field ${fieldMaskSql} ELSE 0 END) AS field_mask
        FROM matched_values
        GROUP BY entry_id
      )
      ${resultSql}
    `).all(...match.params);
    const orderedIds = [...new Set(rows.map((row) => row.id))];
    return {
      rows,
      orderedIds,
      searchSummary: this.entrySearchSummary(query, rows, orderedIds.length),
    };
  }

  entrySearchHitsFromDatabase(db, entryIds, query) {
    const searchText = querySearchText(query);
    const fuzzyFields = queryFuzzyFields(query);
    const hitsByEntry = new Map();
    this.forEachEntrySearchProjectionRecord(db, entryIds, query, (record) => {
      if (!normalizedTextMatches(
        record.normalizedValue || "",
        searchText,
        fuzzyFields.includes(record.field),
      )) {
        return;
      }
      if (!hitsByEntry.has(record.entryId)) {
        hitsByEntry.set(record.entryId, []);
      }
      hitsByEntry.get(record.entryId).push({
        field: record.field,
        value: record.value || "",
        sourceType: record.sourceType,
        sourceId: record.sourceId || "",
        sourcePosition: record.sourcePosition,
        valueType: record.valueType,
      });
    });
    return hitsByEntry;
  }

  buildEntrySearchQuerySession(id, query, dictionary) {
    const db = this.openDictionaryDatabase(id);
    const structural = this.entryQueryWhereClauses(db, dictionary, query);
    const matches = this.entrySearchProjectionMatches(db, query, { structural });
    const orderedIds = matches.orderedIds;
    return {
      orderedIds,
      entryIndexById: new Map(orderedIds.map((entryId, index) => [entryId, index])),
      searchSummary: matches.searchSummary,
    };
  }

  entrySearchQuerySession(id, query, dictionary) {
    return this.currentQuerySession({
      kind: "entries",
      dictionaryId: id,
      dictionaryUpdatedAt: dictionary.updatedAt,
      query,
      build: () => this.buildEntrySearchQuerySession(id, query, dictionary),
    });
  }

  async queryEntriesSearchSession(id, query, dictionary = this.dictionaryQueryContext(id)) {
    const db = this.openDictionaryDatabase(id);
    const session = await this.entrySearchQuerySession(id, query, dictionary);
    const pageIds = session.orderedIds.slice(query.page.offset, query.page.offset + query.page.limit);
    const pageRows = this.entryRowsByIds(db, pageIds);
    const page = this.entrySummariesFromRows(db, pageRows, dictionary);
    const hitsByEntry = this.entrySearchHitsFromDatabase(db, pageRows.map((row) => row.id), query);
    const items = page.map((entry) => ({
      ...entry,
      searchHits: hitsByEntry.get(entry.id) || [],
    }));
    const nextOffset = query.page.offset + pageRows.length;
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
  dictionaryEntryQuery(query, dictionary) {
    const normalizedQuery = normalizeRepositoryEntryQuery(query);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings?.search);
    normalizedQuery.search.rawText = normalizedQuery.search.text;
    normalizedQuery.search.text = searchRuntime.normalizeText(normalizedQuery.search.text);
    return normalizedQuery;
  }

  async queryEntries(id, query = {}) {
    await this.requireDictionary(id);
    const dictionary = this.dictionaryQueryContext(id);
    const normalizedQuery = this.dictionaryEntryQuery(query, dictionary);
    this.prepareQueryCursor("entries", id, dictionary.updatedAt, normalizedQuery);
    if (canUseSqlEntryQuery(normalizedQuery)) {
      return this.queryEntriesSql(id, normalizedQuery, dictionary);
    }
    return this.queryEntriesSearchSession(id, normalizedQuery, dictionary);
  }

  // Segments of the whole result set for the list navigator. Takes the same
  // query as queryEntries (cursor and paging are irrelevant) plus `tz`, the
  // viewer's IANA time zone for date segments.
  async getEntryQueryOverview(id, query = {}) {
    await this.requireDictionary(id);
    const { tz, ...entryQuery } = query;
    let timeZone;
    try {
      timeZone = normalizeOverviewTimeZone(tz);
    } catch (error) {
      if (error instanceof EntryOverviewValidationError) {
        throw apiError(error.message, 400, error.code);
      }
      throw error;
    }
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const normalizedQuery = this.dictionaryEntryQuery(entryQuery, dictionary);
    const sort = normalizedQuery.sort;
    const keyColumn = sort.startsWith("lemma") ? "sort_key" : sort.startsWith("updated") ? "updated_at" : "created_at";
    const keyName = sort.startsWith("lemma") ? "sortKey" : "timestamp";
    let rows;
    if (canUseSqlEntryQuery(normalizedQuery)) {
      const { clauses, params } = this.entryQueryWhereClauses(db, dictionary, normalizedQuery);
      const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      rows = db.prepare(`
        SELECT e.${keyColumn} AS ${keyName}
        FROM entries e
        ${whereSql}
        ORDER BY ${sqlOrderClause(sort, "e")}
      `).all(...params);
    } else {
      // Search results come from the query session, already in sort order; only
      // the hits' keys are read.
      const session = await this.entrySearchQuerySession(id, normalizedQuery, dictionary);
      const keyById = new Map();
      chunkArray(session.orderedIds, 5000).forEach((entryIds) => {
        db.prepare(`SELECT id, ${keyColumn} AS ${keyName} FROM entries WHERE id IN (${sqlPlaceholders(entryIds)})`)
          .all(...entryIds)
          .forEach((row) => keyById.set(row.id, row));
      });
      rows = session.orderedIds.map((entryId) => keyById.get(entryId));
    }
    return buildEntryOverview(rows, { sort, timeZone });
  }

  async getEntryFilterFacts(id, source = {}) {
    const request = normalizeRepositoryEntryFilterFactsRequest(source);
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const generation = this.querySessionCache.generation(id);
    const normalizedId = String(id || "");
    const existingCache = this.entryFilterFactsCache.get(normalizedId);
    const factsCache = existingCache?.generation === generation
      ? existingCache.facts
      : new Map();
    if (factsCache !== existingCache?.facts) {
      this.entryFilterFactsCache.set(normalizedId, { generation, facts: factsCache });
    }
    const factEntries = [];

    request.filters.forEach((item) => {
      const identity = JSON.stringify(item.filter);
      let available = factsCache.get(identity);
      if (available === undefined) {
        const structural = this.entryQueryWhereClauses(db, dictionary, {
          filter: item.filter,
          search: { text: "", fields: [], fuzzyFields: [] },
        });
        const whereSql = structural.clauses.length ? `WHERE ${structural.clauses.join(" AND ")}` : "";
        available = Boolean(db.prepare(`
          SELECT EXISTS(
            SELECT 1 FROM entries e ${whereSql} LIMIT 1
          ) AS available
        `).get(...structural.params)?.available);
        factsCache.set(identity, available);
        if (factsCache.size > 128) {
          factsCache.delete(factsCache.keys().next().value);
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

  entrySqlQueryLocation(db, dictionary, query, entryId) {
    const { clauses, params } = this.entryQueryWhereClauses(db, dictionary, query);
    const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const row = db.prepare(`
      WITH ranked AS (
        SELECT e.id,
          ROW_NUMBER() OVER (ORDER BY ${sqlOrderClause(query.sort, "e")}) - 1 AS result_index
        FROM entries e
        ${whereSql}
      )
      SELECT COUNT(*) AS total,
        MAX(CASE WHEN id = ? THEN result_index END) AS resultIndex
      FROM ranked
    `).get(...params, entryId);
    return {
      total: Number(row?.total || 0),
      resultIndex: Number.isInteger(row?.resultIndex) ? row.resultIndex : -1,
    };
  }

  emptyEntryLocationResult(query, entryId, total, reason = "not_in_results", searchSummary = null) {
    return {
      location: {
        found: false,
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

  async locateEntryQueryWindow(id, entryId, query = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    if (!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(entryId)) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const normalizedQuery = normalizeRepositoryEntryQuery({
      ...query,
      cursor: "",
      windowOffset: "",
    });
    const dictionary = this.dictionaryQueryContext(id);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings?.search);
    normalizedQuery.search.rawText = normalizedQuery.search.text;
    normalizedQuery.search.text = searchRuntime.normalizeText(normalizedQuery.search.text);
    this.prepareQueryCursor("entries", id, dictionary.updatedAt, normalizedQuery);

    let resultIndex = -1;
    let total = 0;
    let pageResult = null;
    let searchSummary = null;
    if (canUseSqlEntryQuery(normalizedQuery)) {
      const location = this.entrySqlQueryLocation(db, dictionary, normalizedQuery, entryId);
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
        found: true,
        entryId,
        resultIndex,
        windowIndex: Math.floor(resultIndex / normalizedQuery.page.limit),
        windowOffset: normalizedQuery.page.offset,
      },
      ...pageResult,
    };
  }

  // Rows in rank order, the shape imports and exports use.
  tagRegistryFromDatabase(db) {
    return db.prepare(`
      SELECT tag, part_of_speech AS partOfSpeech, display_label AS displayLabel, color
      FROM tag_registry
      ORDER BY part_of_speech DESC, position ASC
    `).all().map((row) => ({ ...row, partOfSpeech: Boolean(row.partOfSpeech) }));
  }

  tagRegistryDto(db) {
    return tagRegistryWithAmbiguity(this.tagRegistryFromDatabase(db));
  }

  // Replaces the whole table with `registry`. The UNIQUE position constraint is
  // checked row by row, so every row first moves to a temporary negative position.
  writeTagRegistry(db, registry) {
    const kept = new Set(registry.map((row) => row.tag));
    const remove = db.prepare("DELETE FROM tag_registry WHERE tag = ?");
    db.prepare("SELECT tag FROM tag_registry").all()
      .filter((row) => !kept.has(row.tag))
      .forEach((row) => remove.run(row.tag));
    db.prepare("UPDATE tag_registry SET position = -position - 1").run();
    const upsert = db.prepare(`
      INSERT INTO tag_registry(tag, part_of_speech, position, display_label, color)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(tag) DO UPDATE SET
        part_of_speech = excluded.part_of_speech,
        position = excluded.position,
        display_label = excluded.display_label,
        color = excluded.color
    `);
    const zoneSizes = [0, 0];
    registry.forEach((row) => {
      const zone = row.partOfSpeech ? 1 : 0;
      upsert.run(row.tag, zone, zoneSizes[zone], row.displayLabel, row.color);
      zoneSizes[zone] += 1;
    });
  }

  // New tags join the end of the general zone, in the order given. Returns how
  // many were new.
  registerTags(db, tags) {
    const register = db.prepare(`
      INSERT INTO tag_registry(tag, part_of_speech, position, display_label, color)
      SELECT ?, 0, COALESCE(MAX(position) + 1, 0), '', ''
      FROM tag_registry
      WHERE part_of_speech = 0
      ON CONFLICT(tag) DO NOTHING
    `);
    return tags.reduce((count, tag) => count + Number(register.run(tag).changes), 0);
  }

  tagEntryCount(db, tag) {
    return Number(db.prepare(`
      SELECT COUNT(*) AS entryCount
      FROM (
        SELECT entry_id FROM entry_tags WHERE tag = ?
        UNION
        SELECT entry_id FROM definition_tags WHERE tag = ?
      )
    `).get(tag, tag).entryCount);
  }

  // Display values share their locator with the tag's raw value, which is how
  // they are found: their own `raw_value` is the display text.
  rewriteTagDisplaySearchValues(db, dictionary, tag, displayLabel) {
    db.prepare(`
      DELETE FROM entry_search_values
      WHERE field = 'tags' AND value_type = 'display'
        AND (entry_id, source_type, source_id, source_position) IN (
          SELECT entry_id, source_type, source_id, source_position
          FROM entry_search_values
          WHERE field = 'tags' AND value_type = 'raw' AND raw_value = ?
        )
    `).run(tag);
    if (!displayLabel) {
      return;
    }
    const normalizedLabel = searchSettingsQueryOptions(dictionary.settings?.search).normalizeText(displayLabel);
    db.prepare(`
      INSERT INTO entry_search_values(
        entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value
      )
      SELECT entry_id, field, source_type, source_id, source_position, 'display', ?, ?
      FROM entry_search_values
      WHERE field = 'tags' AND value_type = 'raw' AND raw_value = ?
    `).run(displayLabel, normalizedLabel, tag);
  }

  tagRegistryRowsWithCounts(db, dictionary) {
    const snapshot = this.entryTagIdentitySnapshotFromDatabase(db, dictionary);
    const countByTag = new Map(snapshot.identities.map((identity) => [identity.value, identity.entryCount]));
    return tagRegistryWithAmbiguity(dictionary.tagRegistry)
      .map((row) => ({ ...row, entryCount: countByTag.get(row.tag) }));
  }

  async getTagRegistry(id) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    return {
      id,
      generation: this.querySessionCache.generation(id),
      tags: this.tagRegistryRowsWithCounts(db, dictionary),
    };
  }

  // Colors only change how the app draws a tag, so they leave query sessions
  // alone. Display labels are also search text.
  async changeTagRegistry(id, change) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const now = new Date().toISOString();
    const registry = applyTagRegistryChange(
      dictionary.tagRegistry,
      change,
      (tag) => this.tagEntryCount(db, tag),
    );
    const previousRow = dictionary.tagRegistry.find((row) => row.tag === change.tag);
    const nextRow = registry.find((row) => row.tag === change.tag);
    const labelChanged = change.op === "update" && previousRow.displayLabel !== nextRow.displayLabel;
    db.exec("BEGIN IMMEDIATE");
    try {
      this.writeTagRegistry(db, registry);
      if (labelChanged) {
        this.rewriteTagDisplaySearchValues(db, dictionary, change.tag, nextRow.displayLabel);
      }
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    if (change.op !== "update" || labelChanged) {
      this.invalidateQuerySessions(id);
    }
    return {
      id,
      updatedAt: now,
      tagRegistry: this.tagRegistryRowsWithCounts(db, { ...dictionary, tagRegistry: registry }),
    };
  }

  entryTagIdentitySnapshotFromDatabase(db, dictionary) {
    const dictionaryId = String(dictionary?.id || "");
    const generation = this.querySessionCache.generation(dictionaryId);
    const cached = this.tagIdentitySnapshotCache.get(dictionaryId);
    if (cached?.generation === generation) {
      return cached.snapshot;
    }
    // Entry tags count through their covering index; definition-only rows add to them.
    const entryCountsByTag = new Map(db.prepare(`
      SELECT tag, COUNT(DISTINCT entry_id) AS entryCount
      FROM entry_tags
      GROUP BY tag
    `).all().map((row) => [row.tag, row.entryCount]));
    db.prepare(`
      SELECT tag, COUNT(*) AS entryCount
      FROM (${definitionOnlyTagRowsSql()})
      GROUP BY tag
    `).all().forEach((row) => {
      entryCountsByTag.set(row.tag, (entryCountsByTag.get(row.tag) || 0) + row.entryCount);
    });
    const identities = tagRegistryWithAmbiguity(dictionary.tagRegistry).map((row) => ({
      value: row.tag,
      displayLabel: row.displayLabel || row.tag,
      entryCount: entryCountsByTag.get(row.tag) || 0,
      isPartOfSpeech: row.partOfSpeech,
      displayAmbiguous: row.displayAmbiguous,
    }));
    const partValues = this.configuredPartValues(dictionary);
    let noPartOfSpeechCount = 0;
    if (partValues.length) {
      noPartOfSpeechCount = Number(db.prepare(`
        SELECT COUNT(*) AS entryCount
        FROM entries e
        WHERE NOT EXISTS (
          SELECT 1 FROM entry_tags part_tags
          WHERE part_tags.entry_id = e.id
            AND part_tags.tag IN (${sqlPlaceholders(partValues)})
        ) AND NOT EXISTS (
          SELECT 1 FROM definition_tags part_tags
          WHERE part_tags.entry_id = e.id
            AND part_tags.tag IN (${sqlPlaceholders(partValues)})
        )
      `).get(...partValues, ...partValues)?.entryCount || 0);
    } else {
      noPartOfSpeechCount = Number(
        db.prepare("SELECT COUNT(*) AS entryCount FROM entries").get()?.entryCount || 0,
      );
    }

    const snapshot = {
      generation,
      identities,
      noPartOfSpeechCount,
    };
    this.tagIdentitySnapshotCache.set(dictionaryId, { generation, snapshot });
    return snapshot;
  }

  entryPartStatsFromDatabase(db, dictionary) {
    const snapshot = this.entryTagIdentitySnapshotFromDatabase(db, dictionary);
    const partValues = this.configuredPartValues(dictionary);
    const multiPartEntryCount = partValues.length
      ? Number(db.prepare(`
        SELECT COUNT(*) AS entryCount
        FROM (
          SELECT entry_id
          FROM (${effectiveTagRowsSql(`tag IN (${sqlPlaceholders(partValues)})`)})
          GROUP BY entry_id
          HAVING COUNT(*) >= 2
        )
      `).get(...partValues, ...partValues)?.entryCount || 0)
      : 0;
    return {
      parts: snapshot.identities
        .filter((identity) => identity.isPartOfSpeech)
        .map((identity) => ({
          part: identity.value,
          displayLabel: identity.displayLabel,
          entryCount: identity.entryCount,
        })),
      noPartOfSpeechCount: snapshot.noPartOfSpeechCount,
      multiPartEntryCount,
    };
  }

  configuredPartValues(dictionary) {
    return dictionary.tagRegistry.filter((row) => row.partOfSpeech).map((row) => row.tag);
  }

  // Calls `collect(tags)` once per entry with at least one effective tag
  // (restricted to `tags` when given), tags sorted by binary value. Entry tags
  // stream from the table; the few definition-only tags are merged in from memory.
  forEachEntryEffectiveTagSet(db, collect, tags = null) {
    const condition = tags ? `tag IN (${sqlPlaceholders(tags)})` : "";
    const tagParams = tags || [];
    const definitionOnlyTags = new Map();
    db.prepare(definitionOnlyTagRowsSql(condition)).all(...tagParams).forEach((row) => {
      if (!definitionOnlyTags.has(row.entry_id)) {
        definitionOnlyTags.set(row.entry_id, []);
      }
      definitionOnlyTags.get(row.entry_id).push(row.tag);
    });
    const collectEntry = (entryId, entryTags) => {
      const extraTags = definitionOnlyTags.get(entryId);
      if (!extraTags) {
        collect(entryTags);
        return;
      }
      definitionOnlyTags.delete(entryId);
      collect([...entryTags, ...extraTags].sort(compareBinary));
    };
    const rows = db.prepare(`
      SELECT entry_id AS entryId, tag
      FROM entry_tags
      ${condition ? `WHERE ${condition}` : ""}
      ORDER BY entry_id ASC, tag ASC
    `).iterate(...tagParams);
    let currentEntryId = null;
    let currentTags = [];
    for (const row of rows) {
      if (currentEntryId !== row.entryId) {
        if (currentTags.length) {
          collectEntry(currentEntryId, currentTags);
        }
        currentEntryId = row.entryId;
        currentTags = [];
      }
      currentTags.push(row.tag);
    }
    if (currentTags.length) {
      collectEntry(currentEntryId, currentTags);
    }
    definitionOnlyTags.forEach((entryTags) => collect(entryTags.sort(compareBinary)));
  }

  entryPartSetStatsFromDatabase(db, dictionary) {
    const identitySnapshot = this.entryTagIdentitySnapshotFromDatabase(db, dictionary);
    const identityByValue = new Map(identitySnapshot.identities.map((identity) => [identity.value, identity]));
    const partValues = this.configuredPartValues(dictionary);
    const partSets = new Map();
    let multiPartEntryCount = 0;
    if (partValues.length) {
      this.forEachEntryEffectiveTagSet(db, (parts) => {
        if (parts.length < 2) {
          return;
        }
        multiPartEntryCount += 1;
        const key = JSON.stringify(parts);
        const existing = partSets.get(key);
        if (existing) {
          existing.entryCount += 1;
        } else {
          partSets.set(key, { parts, entryCount: 1 });
        }
      }, partValues);
    }
    const rows = [...partSets.values()]
      .map((row) => {
        const parts = [...row.parts]
          .sort((left, right) => tagRank(left, dictionary.tagRegistry) - tagRank(right, dictionary.tagRegistry));
        return {
          parts,
          entryCount: row.entryCount,
          displayText: parts.map((part) => identityByValue.get(part).displayLabel).join(" + "),
        };
      })
      .sort((left, right) => (
        right.entryCount - left.entryCount
        || left.displayText.localeCompare(right.displayText, "zh-CN")
      ))
      .map(({ parts, entryCount }) => ({ parts, entryCount }));
    return {
      partSetCount: rows.length,
      multiPartEntryCount,
      rows,
    };
  }

  entryTagStatsFromDatabase(db, dictionary) {
    const snapshot = this.entryTagIdentitySnapshotFromDatabase(db, dictionary);
    return {
      tags: snapshot.identities
        .filter((identity) => !identity.isPartOfSpeech && identity.entryCount > 0)
        .map((identity) => ({
          tag: identity.value,
          displayLabel: identity.displayLabel,
          entryCount: identity.entryCount,
        })),
    };
  }

  entryTagSetStatsFromDatabase(db, dictionary) {
    const tagSets = new Map();
    let taggedEntryCount = 0;
    let multiTagEntryCount = 0;
    this.forEachEntryEffectiveTagSet(db, (tags) => {
      taggedEntryCount += 1;
      if (tags.length >= 2) {
        multiTagEntryCount += 1;
      }
      const key = JSON.stringify(tags);
      const existing = tagSets.get(key);
      if (existing) {
        existing.entryCount += 1;
      } else {
        tagSets.set(key, { tags, entryCount: 1 });
      }
    });

    const rows = [...tagSets.values()]
      .map((row) => ({
        entryCount: row.entryCount,
        tags: [...row.tags]
          .sort((left, right) => tagRank(left, dictionary.tagRegistry) - tagRank(right, dictionary.tagRegistry)),
      }))
      .sort((left, right) => (
        right.entryCount - left.entryCount
        || JSON.stringify(left.tags).localeCompare(JSON.stringify(right.tags), "zh-CN")
      ));
    const entryCount = Number(db.prepare("SELECT COUNT(*) AS entryCount FROM entries").get()?.entryCount || 0);
    return {
      tagSetCount: rows.length,
      taggedEntryCount,
      untaggedEntryCount: Math.max(0, entryCount - taggedEntryCount),
      multiTagEntryCount,
      rows,
    };
  }

  analysisEntryStatsFromDatabase(db) {
    const row = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM entries) AS entryCount,
        (SELECT COUNT(*) FROM definitions WHERE TRIM(COALESCE(meaning, '')) <> '') AS definitionCount,
        (SELECT COUNT(DISTINCT entry_id) FROM definitions WHERE TRIM(COALESCE(meaning, '')) <> '') AS definitionEntryCount,
        (SELECT COUNT(DISTINCT definition_id) FROM definition_examples) AS exampleCount,
        (SELECT COUNT(DISTINCT entry_id) FROM definition_examples) AS exampleEntryCount,
        (SELECT COUNT(*) FROM entries WHERE TRIM(COALESCE(notes, '')) <> '') AS noteEntryCount,
        (SELECT COUNT(DISTINCT entry_id) FROM entry_sources) AS sourceEntryCount,
        (SELECT COUNT(*) FROM (
          SELECT entry_id
          FROM entry_sources
          GROUP BY entry_id
          HAVING COUNT(*) >= 2
        )) AS multiSourceEntryCount,
        (SELECT COUNT(*) FROM entries WHERE TRIM(COALESCE(pronunciation, '')) <> '') AS ipaEntryCount,
        (SELECT COUNT(*) FROM entries isolated
          WHERE NOT EXISTS (SELECT 1 FROM entry_sources own WHERE own.entry_id = isolated.id)
            AND NOT EXISTS (SELECT 1 FROM entry_sources ref WHERE ref.target_entry_id = isolated.id)
        ) AS isolatedRootEntryCount
    `).get() || {};
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value || 0)]));
  }

  analysisActivityStatsFromDatabase(db, limit) {
    const dateBuckets = (column) => {
      const limitClause = Number.isSafeInteger(limit) && limit > 0 ? "LIMIT ?" : "";
      const statement = db.prepare(`
        SELECT STRFTIME('%Y-%m-%d', ${column}) AS day, COUNT(*) AS entryCount
        FROM entries
        WHERE STRFTIME('%Y-%m-%d', ${column}) IS NOT NULL
        GROUP BY day
        ORDER BY day DESC
        ${limitClause}
      `);
      const rows = limitClause ? statement.all(limit) : statement.all();
      return rows.reverse().map((row) => ({
        day: row.day,
        entryCount: row.entryCount,
      }));
    };
    return {
      created: dateBuckets("created_at"),
      updated: dateBuckets("updated_at"),
    };
  }

  analysisOrthographyStatsFromDatabase(db) {
    return buildOrthographyDistribution(db.prepare(`
      SELECT id, lemma
      FROM entries
      WHERE COALESCE(lemma, '') <> ''
      ORDER BY position ASC, id ASC
    `).all());
  }

  analysisRootFamiliesFromTopology(id, db) {
    const topology = this.currentRootTopology(id, db);
    const families = topology.groups
      .filter((group) => group.derivedIds.length > 0)
      .sort((left, right) => (
        right.derivedIds.length - left.derivedIds.length
        || compareEntryRecordsInSqlOrder(
          topology.entriesById.get(left.rootId),
          topology.entriesById.get(right.rootId),
          "lemmaAsc",
        )
      ));
    return {
      familyCount: families.length,
      rows: families.map((group) => ({
        rootId: group.rootId,
        lemma: topology.entriesById.get(group.rootId)?.lemma || "",
        derivedEntryCount: group.derivedIds.length,
      })),
    };
  }

  async queryAnalysis(id, source = {}) {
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
    const taskResults = {};
    plan.tasks.forEach((task) => {
      if (task === "entryStats") {
        taskResults.entryStats = this.analysisEntryStatsFromDatabase(db);
      } else if (task === "partStats") {
        taskResults.partStats = this.entryPartStatsFromDatabase(db, dictionary);
      } else if (task === "partSetStats") {
        taskResults.partSetStats = this.entryPartSetStatsFromDatabase(db, dictionary);
      } else if (task === "tagStats") {
        taskResults.tagStats = this.entryTagStatsFromDatabase(db, dictionary);
      } else if (task === "tagSetStats") {
        taskResults.tagSetStats = this.entryTagSetStatsFromDatabase(db, dictionary);
      } else if (task === "orthographyStats") {
        taskResults.orthographyStats = this.analysisOrthographyStatsFromDatabase(db);
      } else if (task === "activityStats") {
        taskResults.activityStats = this.analysisActivityStatsFromDatabase(db, plan.activityLimit);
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

  directDerivedEntries(db, sourceEntry, { sort = "lemmaAsc" } = {}) {
    if (!sourceEntry) {
      return [];
    }
    return db.prepare(`
      SELECT DISTINCT ${entrySelectColumns("e")}
      FROM entries e
      JOIN entry_sources s ON s.entry_id = e.id
      WHERE s.target_entry_id = ?
        AND e.id <> ?
      ORDER BY ${sqlOrderClause(sort, "e")}
    `).all(sourceEntry.id, sourceEntry.id)
      .map((row) => this.entryFromRow(db, row))
      .filter(Boolean);
  }

  entrySourcesFromDatabase(db, entryId) {
    return db.prepare(`
      SELECT source_text AS sourceText, target_entry_id AS targetEntryId
      FROM entry_sources
      WHERE entry_id = ?
      ORDER BY target_entry_id IS NULL, position ASC
    `).all(entryId);
  }

  rootTopologyFromDatabase(db) {
    const entries = db.prepare(`
      SELECT id, lemma, sort_key AS sortKey, position,
        created_at AS createdAt, updated_at AS updatedAt
      FROM entries
      ORDER BY sort_key ASC, lemma ASC, id ASC
    `).all();
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    const sourceIds = new Map();
    db.prepare(`
      SELECT entry_id AS entryId, target_entry_id AS targetEntryId
      FROM entry_sources
      WHERE target_entry_id IS NOT NULL
    `).all().forEach((row) => {
      if (!sourceIds.has(row.entryId)) {
        sourceIds.set(row.entryId, []);
      }
      sourceIds.get(row.entryId).push(row.targetEntryId);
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

  currentRootTopology(id, db = this.openDictionaryDatabase(id)) {
    return this.rootTopologyCache.getOrCreate({
      dictionaryId: id,
      build: () => this.rootTopologyFromDatabase(db),
    });
  }

  rootTopologyGroupsForSort(topology, sort = "lemmaAsc") {
    const cached = topology.groupsBySort.get(sort);
    if (cached) {
      return cached;
    }
    const compareIds = (leftId, rightId) => compareEntryRecordsInSqlOrder(
      topology.entriesById.get(leftId),
      topology.entriesById.get(rightId),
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

  rootGroupSessionRecordsFromTopology(db, topology, query) {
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
    const matches = this.entrySearchProjectionMatches(db, query, { ordered: false });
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

  serializeRootGroupSessionPage(id, query, dictionary, session, options = {}) {
    const db = this.openDictionaryDatabase(id);
    const page = session.groups.slice(query.offset, query.offset + query.limit);
    const entryIds = page.map((group) => group.rootId).filter(Boolean);
    const rows = this.entryRowsByIds(db, entryIds);
    const entries = this.entrySummariesFromRows(db, rows, dictionary);
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    const nextOffset = query.offset + page.length;
    const hasMore = nextOffset < session.groups.length;
    const windowMetrics = [];
    if (query.offset === 0 || options.includeWindowMetrics) {
      for (let offset = 0; offset < session.groups.length; offset += query.limit) {
        // The list estimates an unloaded window from these: which groups it
        // will show expanded depends on its expansion mode and on the search.
        const metric = {
          groupCount: 0,
          derivedCount: 0,
          derivedGroupCount: 0,
          matchedGroupCount: 0,
          matchedGroupDerivedCount: 0,
        };
        session.groups.slice(offset, offset + query.limit).forEach((group) => {
          metric.groupCount += 1;
          metric.derivedCount += group.derivedIds.length;
          metric.derivedGroupCount += group.derivedIds.length ? 1 : 0;
          if (group.matchedDerivedIds.length) {
            metric.matchedGroupCount += 1;
            metric.matchedGroupDerivedCount += group.derivedIds.length;
          }
        });
        windowMetrics.push(metric);
      }
    }
    return {
      items: page.map((group) => ({
        root: entriesById.get(group.rootId),
        derivedCount: group.derivedIds.length,
        matchedDerivedCount: group.matchedDerivedIds.length,
        rootMatches: Boolean(group.rootMatches),
      })).filter((group) => group.root),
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

  serializeRootGroupEntries(id, rootId, query, dictionary, session) {
    const groupIndex = session.groupIndexByRootId.get(rootId);
    const group = groupIndex === undefined ? null : session.groups[groupIndex];
    if (!group) {
      throw apiError("Root group not found", 404, "root_group_not_found");
    }
    const db = this.openDictionaryDatabase(id);
    const rows = this.entryRowsByIds(db, group.derivedIds);
    const entries = this.entrySummariesFromRows(db, rows, dictionary);
    const matchedIds = new Set(group.matchedDerivedIds);
    return {
      items: entries.map((entry) => ({
        ...entry,
        rootGroupMatch: matchedIds.has(entry.id),
      })),
    };
  }

  async rootGroupQuerySession(id, query, dictionary) {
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

  async querySourceCandidates(id, body) {
    await this.requireDictionary(id);
    const query = normalizeSourceCandidateQuery(body);
    const db = this.openDictionaryDatabase(id);
    if (query.ownerEntryId && !db.prepare("SELECT 1 FROM entries WHERE id = ?").get(query.ownerEntryId)) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const dictionary = this.dictionaryQueryContext(id);
    const normalizedQuery = searchSettingsQueryOptions(dictionary.settings?.search).normalizeText(query.q);
    if (!normalizedQuery) {
      return { items: [], total: 0, limit: query.limit };
    }
    const fuzzy = normalizeEntrySearchSettings(dictionary.settings?.search).etymologyAutocomplete.fuzzy;
    const excludedIds = [...new Set([query.ownerEntryId, ...query.excludeEntryIds].filter(Boolean))];
    // Same projection, normalizer and matcher as the strict/fuzzy lemma search in /entries.
    const matches = db.prepare(`
      SELECT entry_id AS entryId, raw_value AS lemma, normalized_value AS normalizedLemma
      FROM entry_search_values
      WHERE field = 'lemma'
        AND entry_id NOT IN (SELECT value FROM json_each(?))
        AND ${fuzzy ? `${SQLITE_FUZZY_MATCH_FUNCTION}(normalized_value, ?) = 1` : "instr(normalized_value, ?) > 0"}
    `).all(JSON.stringify(excludedIds), normalizedQuery);
    const ranked = rankLemmaCandidates(matches, normalizedQuery, { fuzzy });
    const pageIds = ranked.slice(0, query.limit).map((candidate) => candidate.entryId);
    return {
      items: this.entrySummariesFromRows(db, this.entryRowsByIds(db, pageIds), dictionary),
      total: ranked.length,
      limit: query.limit,
    };
  }

  async getEntryRelations(id, entryId) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const dictionary = this.dictionaryQueryContext(id);
    const entry = this.getEntryFromDatabase(db, entryId);
    if (!entry) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const sources = this.entrySourcesFromDatabase(db, entryId).map((source) => {
      const matchedEntry = source.targetEntryId ? this.getEntryFromDatabase(db, source.targetEntryId) : null;
      return {
        sourceText: matchedEntry?.lemma || source.sourceText,
        targetEntryId: source.targetEntryId || "",
        matchedEntryId: matchedEntry?.id || "",
        matchedLemma: matchedEntry?.lemma || "",
        matchedEntry: matchedEntry ? entrySummary(matchedEntry, dictionary) : null,
      };
    });
    const derivedEntries = this.directDerivedEntries(db, entry, { sort: "lemmaAsc" });
    return {
      entryId,
      sources,
      derivedEntries: derivedEntries.map((candidate) => entrySummary(candidate, dictionary)),
    };
  }

  async queryRootGroups(id, query = {}) {
    await this.requireDictionary(id);
    const normalizedQuery = normalizeRootGroupQuery(query);
    const dictionaryContext = this.dictionaryQueryContext(id);
    const searchRuntime = searchSettingsQueryOptions(dictionaryContext.settings?.search);
    normalizedQuery.rawQ = normalizedQuery.q;
    normalizedQuery.q = searchRuntime.normalizeText(normalizedQuery.q);
    this.prepareQueryCursor("rootGroups", id, dictionaryContext.updatedAt, normalizedQuery);
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionaryContext);
    return this.serializeRootGroupSessionPage(id, normalizedQuery, dictionaryContext, session);
  }

  // Segments of the whole root group list for the list navigator: the groups
  // cut by their roots' sort keys, each with its window-metric totals so the
  // list can place a segment under any expansion state. Takes the same query as
  // queryRootGroups (cursor and paging are irrelevant) plus `tz`.
  async getRootGroupQueryOverview(id, query = {}) {
    await this.requireDictionary(id);
    const { tz, ...groupQuery } = query;
    let timeZone;
    try {
      timeZone = normalizeOverviewTimeZone(tz);
    } catch (error) {
      if (error instanceof EntryOverviewValidationError) {
        throw apiError(error.message, 400, error.code);
      }
      throw error;
    }
    const normalizedQuery = normalizeRootGroupEntriesQuery(groupQuery);
    const dictionaryContext = this.dictionaryQueryContext(id);
    const searchRuntime = searchSettingsQueryOptions(dictionaryContext.settings?.search);
    normalizedQuery.rawQ = normalizedQuery.q;
    normalizedQuery.q = searchRuntime.normalizeText(normalizedQuery.q);
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionaryContext);
    const db = this.openDictionaryDatabase(id);
    const { sort } = normalizedQuery;
    const keyColumn = sort.startsWith("lemma") ? "sort_key" : sort.startsWith("updated") ? "updated_at" : "created_at";
    const keyName = sort.startsWith("lemma") ? "sortKey" : "timestamp";
    const keyById = new Map();
    chunkArray(session.groups.map((group) => group.rootId), 5000).forEach((rootIds) => {
      db.prepare(`SELECT id, ${keyColumn} AS ${keyName} FROM entries WHERE id IN (${sqlPlaceholders(rootIds)})`)
        .all(...rootIds)
        .forEach((row) => keyById.set(row.id, row));
    });
    const overview = buildEntryOverview(session.groups.map((group) => keyById.get(group.rootId)), { sort, timeZone });
    overview.buckets.forEach((bucket) => {
      Object.assign(bucket, { derivedCount: 0, derivedGroupCount: 0, matchedGroupCount: 0, matchedGroupDerivedCount: 0 });
      for (let index = bucket.start; index < bucket.start + bucket.count; index += 1) {
        const group = session.groups[index];
        bucket.derivedCount += group.derivedIds.length;
        bucket.derivedGroupCount += group.derivedIds.length ? 1 : 0;
        if (group.matchedDerivedIds.length) {
          bucket.matchedGroupCount += 1;
          bucket.matchedGroupDerivedCount += group.derivedIds.length;
        }
      }
    });
    return overview;
  }

  async queryRootGroupEntries(id, rootId, query = {}) {
    await this.requireDictionary(id);
    const normalizedQuery = normalizeRootGroupEntriesQuery(query);
    const dictionaryContext = this.dictionaryQueryContext(id);
    const searchRuntime = searchSettingsQueryOptions(dictionaryContext.settings?.search);
    normalizedQuery.rawQ = normalizedQuery.q;
    normalizedQuery.q = searchRuntime.normalizeText(normalizedQuery.q);
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionaryContext);
    return this.serializeRootGroupEntries(id, rootId, normalizedQuery, dictionaryContext, session);
  }

  emptyRootGroupLocationResult(query, entryId, total, reason = "not_in_results", searchSummary = null) {
    return {
      location: {
        found: false,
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

  async locateRootGroupQueryWindow(id, entryId, query = {}) {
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
    const normalizedQuery = normalizeRootGroupQuery({
      ...query,
      cursor: "",
      windowOffset: "",
    });
    const dictionary = this.dictionaryQueryContext(id);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings?.search);
    normalizedQuery.rawQ = normalizedQuery.q;
    normalizedQuery.q = searchRuntime.normalizeText(normalizedQuery.q);
    this.prepareQueryCursor("rootGroups", id, dictionary.updatedAt, normalizedQuery);
    const session = await this.rootGroupQuerySession(id, normalizedQuery, dictionary);
    const topology = this.currentRootTopology(id, db);
    const candidateRootIds = topology.rootIdsByEntryId.get(entryId) || [];
    if (preferredRootId && !candidateRootIds.includes(preferredRootId)) {
      throw apiError("Preferred root is not a root of the target entry", 400, "invalid_root_context");
    }

    const rootIds = preferredRootId ? [preferredRootId] : candidateRootIds;
    const candidates = rootIds.map((rootId) => {
      const groupIndex = session.groupIndexByRootId.get(rootId);
      const group = groupIndex === undefined ? null : session.groups[groupIndex];
      const targetVisible = Boolean(
        group
        && (rootId === entryId || group.derivedIds.includes(entryId))
      );
      return targetVisible ? { rootId, groupIndex } : null;
    }).filter(Boolean).sort((left, right) => (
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
        found: true,
        entryId,
        rootId: target.rootId,
        groupIndex: target.groupIndex,
        windowIndex: Math.floor(target.groupIndex / normalizedQuery.limit),
        windowOffset: normalizedQuery.offset,
      },
      ...pageResult,
    };
  }

  async getEntry(id, entryId) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    return this.getEntryFromDatabase(db, entryId);
  }

  getEntryFromDatabase(db, entryId) {
    const row = db.prepare(`SELECT ${entrySelectColumns("e")} FROM entries e WHERE e.id = ?`).get(entryId);
    return this.entryFromRow(db, row);
  }

  morphologyTemplateSlotsFromDatabase(db, { includeContents = true } = {}) {
    const slotFields = includeContents
      ? "id, name, COALESCE(created_at, '') AS createdAt, COALESCE(updated_at, '') AS updatedAt"
      : "id";
    const slots = db.prepare(`
      SELECT ${slotFields}
      FROM morphology_slots
      ORDER BY position ASC, id ASC
    `).all().map((row) => ({ ...row, tables: [] }));
    const bySlot = new Map(slots.map((slot) => [slot.id, slot]));
    const tables = new Map();
    const tableFields = includeContents
      ? "notes, inherits_from AS inheritsFrom, COALESCE(created_at, '') AS createdAt, COALESCE(updated_at, '') AS updatedAt,"
      : "";
    db.prepare(`
      SELECT id, slot_id AS slotId, title, ${tableFields} match_rules_json AS matchRulesJson
      FROM morphology_template_tables
      ORDER BY slot_id ASC, position ASC, id ASC
    `).all().forEach(({ slotId, matchRulesJson, ...metadata }) => {
      const matchRules = JSON.parse(matchRulesJson);
      const table = includeContents
        ? { ...metadata, matchRules, ...(metadata.inheritsFrom ? {} : { rows: [], columns: [] }), cells: [] }
        : { id: metadata.id, title: metadata.title, matchRules };
      bySlot.get(slotId).tables.push(table);
      tables.set(table.id, table);
    });
    if (!includeContents) return slots;
    for (const axis of ["rows", "columns"]) {
      db.prepare(`
        SELECT table_id AS tableId, id, label
        FROM morphology_template_${axis}
        ORDER BY table_id ASC, position ASC, id ASC
      `).all().forEach(({ tableId, id, label }) => tables.get(tableId)[axis].push({ id, label }));
    }
    db.prepare(`
      SELECT table_id AS tableId, row_id AS rowId, column_id AS columnId, kind, source_text AS sourceText,
        target_row_id AS targetRowId, target_column_id AS targetColumnId
      FROM morphology_template_cells
      ORDER BY table_id ASC, row_id ASC, column_id ASC
    `).all().forEach((row) => tables.get(row.tableId).cells.push(morphologyCellFromRow(row)));
    return slots;
  }

  morphologyFromDatabase(db, blob = {}) {
    return {
      functions: normalizeMorphologyFunctions(blob.functions),
      slots: this.morphologyTemplateSlotsFromDatabase(db),
    };
  }


  async saveEntry(id, entry, options = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
    const now = new Date().toISOString();
    const savedEntry = this.normalizeEntryForSave(baseDictionary, entry);
    const nextEntry = {
      ...savedEntry,
      updatedAt: now,
    };
    const existingRow = db.prepare("SELECT position, lemma FROM entries WHERE id = ?").get(nextEntry.id);
    if (options.createOnly && existingRow) {
      throw apiError("Entry ID already exists", 409, "duplicate_entity_ids_scoped", {
        duplicates: [{ id: nextEntry.id, types: ["entry"] }],
      });
    }
    if (options.requireExisting && !existingRow) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const existingSourceKeys = existingRow
      ? this.entrySourcesFromDatabase(db, nextEntry.id).map((source) => source.targetEntryId || "")
      : [];
    const nextSourceKeys = (nextEntry.etymology?.sources || []).map((source) => source.entryId);
    const topologyChanged = !existingRow
      || !orderedStringsEqual(existingSourceKeys, nextSourceKeys);
    const position = existingRow
      ? existingRow.position
      : Number(db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS position FROM entries").get()?.position || 0);

    let registeredTagCount = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      this.resolveDefinitionExamples(db, id, nextEntry, now);
      registeredTagCount = this.writeEntryProjection(db, nextEntry, position, baseDictionary);
      if (options.sourceBinding) {
        const binding = options.sourceBinding;
        if (!options.createOnly || typeof binding.ownerEntryId !== "string"
          || !Number.isInteger(binding.sourcePosition) || binding.sourcePosition < 0
          || !Array.isArray(binding.expectedSources) || typeof binding.expectedUpdatedAt !== "string"
          || binding.expectedSources.some((item) => !item || typeof item.entryId !== "string" || typeof item.text !== "string")) {
          throw apiError("Invalid source binding", 400, "invalid_source_binding");
        }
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
        const ownerPosition = db.prepare("SELECT position FROM entries WHERE id = ?").get(owner.id).position;
        this.writeEntryProjection(db, updatedOwner, ownerPosition, baseDictionary);
      }
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    if (topologyChanged) {
      this.invalidateRootTopology(id);
    } else {
      this.refreshRootTopologyEntryRecords(id, db, [nextEntry.id]);
    }
    return {
      id,
      updatedAt: now,
      entry: this.getEntryFromDatabase(db, nextEntry.id),
      ...(options.sourceBinding ? { ownerEntry: this.getEntryFromDatabase(db, options.sourceBinding.ownerEntryId) } : {}),
      ...(registeredTagCount ? { tagRegistry: this.tagRegistryDto(db) } : {}),
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  async deleteEntry(id, entryId) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const existingRow = db.prepare("SELECT id FROM entries WHERE id = ?").get(entryId);
    if (!existingRow) {
      throw apiError("Entry not found", 404, "entry_not_found");
    }
    const now = new Date().toISOString();
    const referencingIds = db.prepare("SELECT DISTINCT entry_id AS id FROM entry_sources WHERE target_entry_id = ? AND entry_id <> ?").all(entryId, entryId);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM definitions WHERE entry_id = ?").run(entryId);
      db.prepare("DELETE FROM entry_tags WHERE entry_id = ?").run(entryId);
      db.prepare("DELETE FROM entry_sources WHERE entry_id = ?").run(entryId);
      db.prepare("DELETE FROM entries WHERE id = ?").run(entryId);
      const context = this.baseDictionarySnapshot(id, []);
      referencingIds.forEach(({ id: ownerId }) => this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, ownerId), context));
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateDictionaryCaches(id);
    return {
      id,
      updatedAt: now,
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  async patchEntries(id, updates = [], options = {}) {
    const edits = updates.map((update) => {
      const entryId = String(update?.id || "").trim();
      const patch = update?.patch && typeof update.patch === "object" && !Array.isArray(update.patch)
        ? update.patch
        : {};
      const invalidFields = Object.keys(patch).filter((field) => !ENTRY_PATCH_ALLOWED_FIELDS.has(field));
      if (invalidFields.length) {
        throw apiError("Unsupported entry patch fields", 400, "unsupported_entry_patch_fields", {
          fields: invalidFields,
        });
      }
      if (Object.hasOwn(patch, "tags") && !Array.isArray(patch.tags)) {
        throw apiError("Entry patch tags must be an array", 400, "entry_patch_tags_invalid");
      }
      if (Object.hasOwn(patch, "pronunciation") && typeof patch.pronunciation !== "string") {
        throw apiError("Entry patch pronunciation must be a string", 400, "entry_patch_pronunciation_invalid");
      }
      return { id: entryId, apply: (entry) => ({ ...entry, ...patch }) };
    });
    return this.writeEntryEdits(id, edits, options);
  }

  // Applies validated edits: each `apply(entry)` returns the edited entry.
  // Internal callers may edit fields that PATCH /entries does not accept.
  async writeEntryEdits(id, edits, options = {}) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const baseDictionary = this.baseDictionarySnapshot(id, ["morphology"]);
    const now = new Date().toISOString();
    const changedEntries = new Map();
    const hasSettings = Object.hasOwn(options, "settings");
    const nextSettings = hasSettings
      ? mergeOtherSettings(baseDictionary.settings, options.settings)
      : null;
    // Entries saved together with settings follow the settings being saved.
    const projectionDictionary = {
      ...baseDictionary,
      settings: nextSettings || baseDictionary.settings,
    };

    edits.forEach(({ id: entryId, apply }) => {
      const existingEntry = changedEntries.get(entryId) || this.getEntryFromDatabase(db, entryId);
      if (!existingEntry) {
        throw apiError("Entry not found", 404, "entry_not_found");
      }
      const patchedEntry = this.normalizeEntryForSave(projectionDictionary, {
        ...apply(existingEntry),
        id: entryId,
        updatedAt: now,
      });
      changedEntries.set(entryId, {
        ...patchedEntry,
        updatedAt: now,
      });
    });
    const rebuildSearchProjections = hasSettings
      && searchNormalizationSettingsKey(baseDictionary.settings) !== searchNormalizationSettingsKey(nextSettings);
    if (!edits.length && !hasSettings) {
      return {
        id,
        updatedAt: baseDictionary.updatedAt || "",
        entries: [],
      };
    }
    let registeredTagCount = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (hasSettings) {
        this.writeModuleBlob(db, "settings", nextSettings, now);
      }
      changedEntries.forEach((patchedEntry) => {
        const row = db.prepare("SELECT position FROM entries WHERE id = ?").get(patchedEntry.id);
        registeredTagCount += this.writeEntryProjection(db, patchedEntry, row?.position ?? 0, projectionDictionary);
      });
      if (rebuildSearchProjections) {
        this.rebuildEntrySearchProjection(db, projectionDictionary);
        this.rebuildEntryMorphologySearchProjection(db, projectionDictionary);
        this.rebuildCorpusSearchText(db, projectionDictionary.settings);
      }
      this.touchDictionary(db, id, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    this.invalidateQuerySessions(id);
    this.refreshRootTopologyEntryRecords(id, db, [...changedEntries.keys()]);
    return {
      id,
      updatedAt: now,
      entries: [...changedEntries.values()].map((entry) => withArrangedTags(entry, canonicalTags)),
      ...(hasSettings ? { settings: nextSettings } : {}),
      ...(registeredTagCount ? { tagRegistry: this.tagRegistryDto(db) } : {}),
    };
  }

  // Whole-dictionary edits computed from saved settings, so the app never needs
  // every entry. A dry run only counts the entries the operation would write.
  async batchUpdateEntries(id, { operation, mode, dryRun = false }) {
    await this.requireDictionary(id);
    const db = this.openDictionaryDatabase(id);
    const settings = this.baseDictionarySnapshot(id, []).settings;
    const overwrite = mode === "all";
    const edits = db.prepare("SELECT id, lemma, pronunciation FROM entries ORDER BY position ASC, id ASC").all()
      .filter((row) => row.lemma.trim() && (overwrite || !row.pronunciation))
      .map((row) => {
        const pronunciation = generateIpaFromLemma(row.lemma, settings.ipa);
        return { id: row.id, apply: (entry) => ({ ...entry, pronunciation }) };
      });
    if (dryRun || !edits.length) {
      return { operation, targetCount: edits.length, dryRun: Boolean(dryRun) };
    }
    const saved = await this.writeEntryEdits(id, edits);
    return {
      id,
      updatedAt: saved.updatedAt,
      operation,
      targetCount: edits.length,
      dryRun: false,
      summary: this.dictionarySummaryFromDatabase(db),
    };
  }

  async activateDictionary(id) {
    await this.withIndexLock(async () => {
      const index = await this.readIndexFile();
      await this.requireDictionaryInIndex(id, index);
      await this.writeIndexFile({ ...index, activeDictionaryId: id });
    });
  }

  async deleteDictionary(id) {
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

  async updatePreferences(preferences) {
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

  async hasDictionary(id) {
    const index = await this.readIndex();
    if (!index.dictionaryIds.includes(id)) {
      return false;
    }
    try {
      await fs.access(this.dictionaryPath(id));
      return true;
    } catch {
      return false;
    }
  }

  async requireDictionary(id) {
    const index = await this.readIndex();
    return this.requireDictionaryInIndex(id, index);
  }

  async requireDictionaryInIndex(id, index) {
    if (!index.dictionaryIds.includes(id)) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    try {
      await fs.access(this.dictionaryPath(id));
    } catch {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    return index;
  }

  baseDictionarySnapshot(id, modules) {
    const db = this.openDictionaryDatabase(id);
    const meta = db.prepare(`
      SELECT id, name, language, description, created_at AS createdAt, updated_at AS updatedAt
      FROM dictionary_meta
      WHERE id = ?
    `).get(id);
    if (!meta) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    const moduleNames = ["settings", ...modules];
    const blobs = new Map(db.prepare(`SELECT module, value_json AS valueJson FROM module_blobs WHERE module IN (${sqlPlaceholders(moduleNames)})`)
      .all(...moduleNames)
      .map((row) => [row.module, JSON.parse(row.valueJson)]));
    return {
      id: meta.id,
      name: meta.name,
      language: meta.language || "",
      description: meta.description || "",
      settings: blobs.get("settings") || {},
      tagRegistry: this.tagRegistryFromDatabase(db),
      ...(modules.includes("docs") ? { docs: blobs.get("docs") || {} } : {}),
      ...(modules.includes("morphology") ? { morphology: this.morphologyFromDatabase(db, blobs.get("morphology") || {}) } : {}),
      createdAt: meta.createdAt || "",
      updatedAt: meta.updatedAt || "",
      entries: [],
    };
  }

  normalizeDictionaryForRuntimeSave(dictionary) {
    return this.normalizeDictionary({
      ...dictionary,
      entries: [],
      corpus: {},
      morphology: {},
    });
  }

  normalizeEntryForSave(baseDictionary, entry) {
    createEntryMorphologyValidator(baseDictionary.morphology)(entry);
    const normalized = this.normalizeDictionary({
      ...baseDictionary,
      corpus: {},
      morphology: {},
      entries: [entry],
    }).entries[0];
    return normalized;
  }

  touchDictionary(db, id, updatedAt) {
    db.prepare("UPDATE dictionary_meta SET updated_at = ? WHERE id = ?").run(updatedAt, id);
  }

  writeModuleBlob(db, module, value, updatedAt) {
    db.prepare(`
      INSERT INTO module_blobs(module, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(module) DO UPDATE SET
        value_json = excluded.value_json,
        updated_at = excluded.updated_at
    `).run(module, JSON.stringify(value || {}), updatedAt);
  }

  morphologyReferenceChanges(db, { removedTables, shapeChanges }) {
    const changes = {
      layers: [],
      dropped: [],
      moved: [],
      possiblyEmpty: new Map(),
      entryIdsWithRemovedNotes: new Set(),
      details: { referenceCount: 0, targets: [], references: [] },
    };
    const targets = new Map();
    const sample = [];
    const compareSample = (a, b) => a.position - b.position
      || a.reference.entryId.localeCompare(b.reference.entryId)
      || a.reference.tableId.localeCompare(b.reference.tableId)
      || (a.reference.rowId || "").localeCompare(b.reference.rowId || "")
      || (a.reference.columnId || "").localeCompare(b.reference.columnId || "");
    const record = (reference, affectedTargets, position) => {
      changes.details.referenceCount += 1;
      const candidate = { reference, position };
      if (sample.length < 50 || compareSample(candidate, sample.at(-1)) < 0) {
        const index = sample.findIndex((item) => compareSample(candidate, item) < 0);
        if (index < 0) sample.push(candidate);
        else sample.splice(index, 0, candidate);
        if (sample.length > 50) sample.pop();
      }
      affectedTargets.forEach((target) => {
        const key = JSON.stringify([target.tableId, target.rowId, target.columnId]);
        if (!targets.has(key)) targets.set(key, { target, entryIds: new Set() });
        targets.get(key).entryIds.add(reference.entryId);
      });
    };
    const deletedTableTarget = (id) => ({ tableId: id, label: removedTables.get(id).title || id });
    chunkArray([...removedTables.keys()]).forEach((ids) => {
      for (const row of db.prepare(`
        SELECT et.entry_id AS entryId, et.template_table_id AS tableId, e.lemma, e.position, e.morphology_mode AS mode
        FROM entry_morphology_tables et JOIN entries e ON e.id = et.entry_id
        WHERE et.template_table_id IN (${sqlPlaceholders(ids)})
        ORDER BY e.position ASC, e.id ASC, et.template_table_id ASC
      `).iterate(...ids)) {
        const { entryId, lemma, tableId, mode } = row;
        changes.layers.push(row);
        changes.entryIdsWithRemovedNotes.add(entryId);
        record({ entryId, lemma, tableId, reason: mode === "manual" ? "manual_table" : "overlay" },
          [deletedTableTarget(tableId)], row.position);
      }
    });
    const axisTarget = (shape, axis, field, id) => {
      const position = shape[axis].findIndex((item) => item.id === id);
      return { tableId: shape.id, [field]: id, label: shape[axis][position].label || String(position + 1) };
    };
    chunkArray([...removedTables.keys(), ...shapeChanges.keys()]).forEach((ids) => {
      for (const row of db.prepare(`
        SELECT ov.entry_id AS entryId, ov.template_table_id AS tableId, ov.row_id AS rowId, ov.column_id AS columnId,
          ov.kind, ov.value, e.lemma, e.position, e.morphology_mode AS mode, et.notes
        FROM entry_morphology_cell_overrides ov
        JOIN entries e ON e.id = ov.entry_id
        JOIN entry_morphology_tables et ON et.entry_id = ov.entry_id AND et.template_table_id = ov.template_table_id
        WHERE ov.template_table_id IN (${sqlPlaceholders(ids)})
        ORDER BY e.position ASC, e.id ASC, ov.template_table_id ASC, ov.row_id ASC, ov.column_id ASC
      `).iterate(...ids)) {
        const { entryId, lemma, tableId, rowId, columnId } = row;
        const reference = { entryId, lemma, tableId, rowId, columnId, reason: "override" };
        if (removedTables.has(tableId)) {
          record(reference, [deletedTableTarget(tableId)], row.position);
          continue;
        }
        const { beforeShape, nextRowIds, nextColumnIds, axisMapping } = shapeChanges.get(tableId);
        const nextRowId = axisMapping ? axisMapping.rowIds.get(rowId) : rowId;
        const nextColumnId = axisMapping ? axisMapping.columnIds.get(columnId) : columnId;
        const affectedTargets = [];
        if (!nextRowIds.has(nextRowId)) affectedTargets.push(axisTarget(beforeShape, "rows", "rowId", rowId));
        if (!nextColumnIds.has(nextColumnId)) affectedTargets.push(axisTarget(beforeShape, "columns", "columnId", columnId));
        if (affectedTargets.length) {
          record(reference, affectedTargets, row.position);
          changes.dropped.push(row);
          if (row.mode === "auto" && !row.notes.trim()) {
            changes.possiblyEmpty.set(JSON.stringify([entryId, tableId]), row);
          }
        } else if (rowId !== nextRowId || columnId !== nextColumnId) {
          changes.moved.push({ ...row, nextRowId, nextColumnId });
        }
      }
    });
    changes.details.targets = [...targets.values()].map(({ target, entryIds }) => ({ ...target, entryCount: entryIds.size }));
    changes.details.references = sample.map(({ reference }) => reference);
    return changes;
  }

  removeMorphologyReferences(db, changes) {
    if (changes.layers.length) {
      const remove = db.prepare("DELETE FROM entry_morphology_tables WHERE entry_id = ? AND template_table_id = ?");
      changes.layers.forEach(({ entryId, tableId }) => remove.run(entryId, tableId));
    }
    if (changes.dropped.length || changes.moved.length) {
      const remove = db.prepare(`
        DELETE FROM entry_morphology_cell_overrides
        WHERE entry_id = ? AND template_table_id = ? AND row_id = ? AND column_id = ?
      `);
      const removeOverride = ({ entryId, tableId, rowId, columnId }) => remove.run(entryId, tableId, rowId, columnId);
      changes.dropped.forEach(removeOverride);
      changes.moved.forEach(removeOverride);
    }
  }

  restoreMorphologyReferences(db, changes, dictionary) {
    if (changes.moved.length) {
      const insert = db.prepare(`
        INSERT INTO entry_morphology_cell_overrides(entry_id, template_table_id, row_id, column_id, kind, value)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      changes.moved.forEach(({ entryId, tableId, nextRowId, nextColumnId, kind, value }) => {
        insert.run(entryId, tableId, nextRowId, nextColumnId, kind, value);
      });
    }
    if (changes.possiblyEmpty.size) {
      const prune = db.prepare(`
        DELETE FROM entry_morphology_tables
        WHERE entry_id = ? AND template_table_id = ?
          AND NOT EXISTS (
            SELECT 1 FROM entry_morphology_cell_overrides
            WHERE entry_id = ? AND template_table_id = ?
          )
      `);
      changes.possiblyEmpty.forEach(({ entryId, tableId }) => {
        if (prune.run(entryId, tableId, entryId, tableId).changes) changes.entryIdsWithRemovedNotes.add(entryId);
      });
    }
    changes.entryIdsWithRemovedNotes.forEach((entryId) => {
      this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, entryId), dictionary);
    });
  }

  automaticMorphologyEntryInputs(db) {
    const entries = db.prepare(`
      SELECT id FROM entries WHERE morphology_mode = 'auto' ORDER BY position ASC, id ASC
    `).all().map(({ id }) => ({ id, tags: [], definitions: [] }));
    this.collectMorphologyMatchTags(db, new Map(entries.map((entry) => [entry.id, entry])));
    return entries;
  }

  morphologyProjectionEntryChanges(db, plan) {
    const { assignmentChanged, tableOrderChanged, generationTableIds, axisOrderTableIds } = plan.projection;
    const rebuild = new Set();
    const reorder = new Map();
    const manualReorder = new Set();
    const tableIds = new Set([...generationTableIds, ...axisOrderTableIds]);
    chunkArray([...tableIds]).forEach((ids) => {
      for (const { entryId, tableId } of db.prepare(`
        SELECT et.entry_id AS entryId, et.template_table_id AS tableId
        FROM entry_morphology_tables et JOIN entries entry ON entry.id = et.entry_id
        WHERE entry.morphology_mode = 'manual' AND et.template_table_id IN (${sqlPlaceholders(ids)})
      `).iterate(...ids)) {
        if (generationTableIds.has(tableId)) rebuild.add(entryId);
        else manualReorder.add(entryId);
      }
    });
    chunkArray([...manualReorder].filter((id) => !rebuild.has(id))).forEach((ids) => {
      for (const { entryId, tableId } of db.prepare(`
        SELECT entry_id AS entryId, template_table_id AS tableId
        FROM entry_morphology_tables
        WHERE entry_id IN (${sqlPlaceholders(ids)})
        ORDER BY entry_id ASC, position ASC, template_table_id ASC
      `).iterate(...ids)) {
        if (!reorder.has(entryId)) reorder.set(entryId, []);
        reorder.get(entryId).push(tableId);
      }
    });
    if (assignmentChanged || tableOrderChanged || tableIds.size) {
      const previous = createMorphologyResolver(plan.previous);
      const next = assignmentChanged || tableOrderChanged ? createMorphologyResolver(plan.next) : previous;
      this.automaticMorphologyEntryInputs(db).forEach((entry) => {
        const before = previous.entryTableIds(entry);
        const after = next === previous ? before : next.entryTableIds(entry);
        const beforeSet = new Set(before);
        if (before.length !== after.length || after.some((id) => !beforeSet.has(id) || generationTableIds.has(id))) {
          rebuild.add(entry.id);
        } else if (!orderedStringsEqual(before, after) || after.some((id) => axisOrderTableIds.has(id))) {
          reorder.set(entry.id, after);
        }
      });
    }
    return { rebuild: [...rebuild], reorder };
  }

  writeMorphologyPlan(db, plan, now, { preserveTimestamps = false } = {}) {
    const { slots, tables, rows, columns, cells } = plan.rows;
    db.exec("PRAGMA defer_foreign_keys = ON");
    if (cells.remove.length) {
      const remove = db.prepare("DELETE FROM morphology_template_cells WHERE table_id = ? AND row_id = ? AND column_id = ?");
      cells.remove.forEach(({ tableId, rowId, columnId }) => remove.run(tableId, rowId, columnId));
    }
    const timestamps = (row) => [row.createdAt || now, preserveTimestamps ? row.updatedAt || now : now];
    if (slots.upsert.length) {
      const upsert = db.prepare(`
        INSERT INTO morphology_slots(id, position, name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET position = excluded.position, name = excluded.name,
          updated_at = excluded.updated_at
      `);
      slots.upsert.forEach((row) => upsert.run(row.id, row.position, row.name, ...timestamps(row)));
    }
    if (tables.upsert.length) {
      const upsert = db.prepare(`
        INSERT INTO morphology_template_tables(id, slot_id, position, title, notes, match_rules_json, inherits_from, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET slot_id = excluded.slot_id, position = excluded.position, title = excluded.title,
          notes = excluded.notes, match_rules_json = excluded.match_rules_json, inherits_from = excluded.inherits_from,
          updated_at = excluded.updated_at
      `);
      tables.upsert.forEach((row) => upsert.run(
        row.id, row.slotId, row.position, row.title, row.notes, JSON.stringify(row.matchRules), row.inheritsFrom, ...timestamps(row),
      ));
    }
    for (const [axis, changes] of [["rows", rows], ["columns", columns]]) {
      if (changes.remove.length) {
        const remove = db.prepare(`DELETE FROM morphology_template_${axis} WHERE id = ?`);
        changes.remove.forEach(({ id }) => remove.run(id));
      }
      if (changes.upsert.length) {
        const upsert = db.prepare(`
          INSERT INTO morphology_template_${axis}(id, table_id, position, label) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET table_id = excluded.table_id, position = excluded.position, label = excluded.label
        `);
        changes.upsert.forEach(({ id, tableId, position, label }) => upsert.run(id, tableId, position, label));
      }
    }
    if (tables.remove.length) {
      const remove = db.prepare("DELETE FROM morphology_template_tables WHERE id = ?");
      tables.remove.forEach(({ id }) => remove.run(id));
    }
    if (slots.remove.length) {
      const remove = db.prepare("DELETE FROM morphology_slots WHERE id = ?");
      slots.remove.forEach(({ id }) => remove.run(id));
    }
    if (cells.upsert.length) {
      const upsert = db.prepare(`
        INSERT INTO morphology_template_cells(table_id, row_id, column_id, kind, source_text, target_row_id, target_column_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(table_id, row_id, column_id) DO UPDATE SET kind = excluded.kind, source_text = excluded.source_text,
          target_row_id = excluded.target_row_id, target_column_id = excluded.target_column_id
      `);
      cells.upsert.forEach((cell) => upsert.run(
        cell.tableId, cell.rowId, cell.columnId, cell.kind, cell.sourceText ?? null,
        cell.targetRowId ?? null, cell.targetColumnId ?? null,
      ));
    }
  }

  entryMorphologyWriter(db) {
    const insertTable = db.prepare(`
      INSERT INTO entry_morphology_tables(entry_id, template_table_id, position, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertOverride = db.prepare(`
      INSERT INTO entry_morphology_cell_overrides(entry_id, template_table_id, row_id, column_id, kind, value)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    return (entry) => entry.morphologyTables.forEach((table, position) => {
      insertTable.run(entry.id, table.tableId, position, table.notes, table.createdAt || entry.createdAt, table.updatedAt || entry.updatedAt);
      table.overrides.forEach(({ rowId, columnId, kind, value }) => {
        insertOverride.run(entry.id, table.tableId, rowId, columnId, kind, value ?? null);
      });
    });
  }


  staticSearchEntriesFromDatabase(db) {
    const rows = db.prepare(`SELECT ${entrySelectColumns("e")} FROM entries e ORDER BY e.position ASC`).all();
    const byId = new Map(rows.map((row) => [row.id, {
      id: row.id,
      lemma: row.lemma,
      pronunciation: row.pronunciation || "",
      tags: [],
      definitions: [],
      morphologyTables: [],
      etymology: { sources: [], description: row.etymologyDescription || "" },
      notes: row.notes || "",
    }]));
    const definitionsById = new Map();
    db.prepare(`
      SELECT id, entry_id AS entryId, position, meaning, notes
      FROM definitions
      ORDER BY entry_id ASC, position ASC
    `).all().forEach((row) => {
      const definition = {
        id: row.id,
        meaning: row.meaning || "",
        note: row.notes || "",
        tags: [],
        examples: [],
      };
      byId.get(row.entryId).definitions.push(definition);
      definitionsById.set(row.id, definition);
    });
    db.prepare(`
      SELECT de.definition_id AS definitionId, de.item_id AS itemId, ci.content
      FROM definition_examples de
      JOIN corpus_items ci ON ci.id = de.item_id
      ORDER BY de.definition_id ASC, de.position ASC
    `).all().forEach((row) => {
      definitionsById.get(row.definitionId).examples.push({ itemId: row.itemId, content: row.content });
    });
    db.prepare(`
      SELECT definition_id AS definitionId, tag
      FROM definition_tags
      ORDER BY definition_id ASC, tag ASC
    `).all().forEach((row) => {
      definitionsById.get(row.definitionId).tags.push(row.tag);
    });
    db.prepare(`
      SELECT entry_id AS entryId, tag
      FROM entry_tags
      ORDER BY entry_id ASC, tag ASC
    `).all().forEach((row) => {
      byId.get(row.entryId)?.tags.push(row.tag);
    });
    db.prepare(`
      SELECT entry_id AS entryId, position, target_entry_id AS targetEntryId, source_text AS sourceText
      FROM entry_sources
      ORDER BY entry_id ASC, target_entry_id IS NULL, position ASC
    `).all().forEach((row) => {
      byId.get(row.entryId)?.etymology.sources.push({ entryId: row.targetEntryId || "", text: row.sourceText });
    });
    db.prepare(`
      SELECT entry_id AS entryId, template_table_id AS tableId, notes
      FROM entry_morphology_tables
      ORDER BY entry_id ASC, position ASC, template_table_id ASC
    `).all().forEach((row) => {
      byId.get(row.entryId).morphologyTables.push({
        tableId: row.tableId,
        notes: row.notes,
      });
    });
    return rows.map((row) => byId.get(row.id));
  }

  insertEntrySearchRecords(entry, dictionary, insert, normalizeSearchValue) {
    entrySearchValueRecords(entry, dictionary, { fields: STATIC_ENTRY_SEARCH_FIELDS }).forEach((record) => {
      insert.run(
        entry.id,
        record.field,
        record.sourceType,
        record.sourceId,
        record.sourcePosition,
        record.valueType,
        record.value,
        normalizeSearchValue(record.value),
      );
    });
  }

  writeEntrySearchProjection(db, entry, dictionary) {
    db.prepare("DELETE FROM entry_search_values WHERE entry_id = ?").run(entry.id);
    const insert = db.prepare(`
      INSERT INTO entry_search_values(
        entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings?.search);
    this.insertEntrySearchRecords(entry, dictionary, insert, searchRuntime.normalizeText);
  }

  rebuildEntrySearchProjection(db, dictionary) {
    db.prepare("DELETE FROM entry_search_values").run();
    const insert = db.prepare(`
      INSERT INTO entry_search_values(
        entry_id, field, source_type, source_id, source_position, value_type, raw_value, normalized_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const searchRuntime = searchSettingsQueryOptions(dictionary.settings?.search);
    this.staticSearchEntriesFromDatabase(db).forEach((entry) => {
      this.insertEntrySearchRecords(entry, dictionary, insert, searchRuntime.normalizeText);
    });
  }

  morphologySearchWriter(db, dictionary) {
    const insert = db.prepare(`
      INSERT INTO entry_morphology_search_values(
        entry_id, position, template_table_id, row_id, column_id, raw_value, normalized_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const { normalizeText } = searchSettingsQueryOptions(dictionary.settings?.search);
    const resolver = createMorphologyResolver(dictionary.morphology);
    return (entry) => morphologySearchValueRecords(entry, dictionary, resolver).forEach((record) => {
      insert.run(entry.id, record.sourcePosition, record.tableId, record.rowId, record.columnId, record.value, normalizeText(record.value));
    });
  }

  writeEntryMorphologySearchProjection(db, entry, dictionary) {
    db.prepare("DELETE FROM entry_morphology_search_values WHERE entry_id = ?").run(entry.id);
    this.morphologySearchWriter(db, dictionary)(entry);
  }

  writeEntryMorphologySearchProjections(db, entryIds, dictionary) {
    if (!entryIds.length) return;
    const write = this.morphologySearchWriter(db, dictionary);
    chunkArray(entryIds).forEach((ids) => {
      db.prepare(`DELETE FROM entry_morphology_search_values WHERE entry_id IN (${sqlPlaceholders(ids)})`).run(...ids);
      const rows = db.prepare(`
        SELECT ${entrySelectColumns("e")}
        FROM entries e
        WHERE e.id IN (${sqlPlaceholders(ids)})
        ORDER BY e.position ASC, e.id ASC
      `).all(...ids);
      this.entriesFromRows(db, rows).forEach(write);
    });
  }

  reorderEntryMorphologySearchProjections(db, entryTables, morphology) {
    if (!entryTables.size) return;
    const resolver = createMorphologyResolver(morphology);
    const tableLayouts = new Map();
    const layoutFor = (tableIds) => {
      const key = JSON.stringify(tableIds);
      if (tableLayouts.has(key)) return tableLayouts.get(key);
      let offset = 0;
      const layout = new Map(tableIds.map((tableId) => {
        const { rows, columns } = resolver.tableLayout(tableId);
        const position = { rows, columns, offset };
        offset += rows.size * columns.size;
        return [tableId, position];
      }));
      tableLayouts.set(key, layout);
      return layout;
    };
    const update = db.prepare(`
      UPDATE entry_morphology_search_values SET position = ?
      WHERE entry_id = ? AND template_table_id = ? AND row_id = ? AND column_id = ?
    `);
    chunkArray([...entryTables.keys()]).forEach((ids) => {
      // Read the chunk before updating the same table.
      const records = db.prepare(`
        SELECT entry_id AS entryId, template_table_id AS tableId, row_id AS rowId, column_id AS columnId, position
        FROM entry_morphology_search_values WHERE entry_id IN (${sqlPlaceholders(ids)})
      `).all(...ids);
      records.forEach(({ entryId, tableId, rowId, columnId, position }) => {
        const { rows, columns, offset } = layoutFor(entryTables.get(entryId)).get(tableId);
        const nextPosition = offset + rows.get(rowId) * columns.size + columns.get(columnId);
        if (position !== nextPosition) update.run(nextPosition, entryId, tableId, rowId, columnId);
      });
    });
  }

  rebuildEntryMorphologySearchProjection(db, dictionary) {
    db.prepare("DELETE FROM entry_morphology_search_values").run();
    const write = this.morphologySearchWriter(db, dictionary);
    const rows = db.prepare(`SELECT ${entrySelectColumns("e")} FROM entries e ORDER BY e.position ASC`).all();
    this.entriesFromRows(db, rows).forEach(write);
  }


  // Returns how many tags this write registered. The entry's tags arrive in
  // input order, which decides the order new tags register in.
  writeEntryProjection(db, entry, position, dictionary) {
    const registeredTagCount = this.registerTags(db, effectiveEntryTags(entry));
    const previousLemma = db.prepare("SELECT lemma FROM entries WHERE id = ?").get(entry.id)?.lemma;
    entry.etymology.sources = entry.etymology.sources.map((source) => {
      if (!source.entryId) return source;
      const target = source.entryId === entry.id ? entry : db.prepare("SELECT id, lemma FROM entries WHERE id = ?").get(source.entryId);
      if (!target) throw apiError("Source target not found", 400, "invalid_source_target", { entryId: source.entryId });
      return { entryId: source.entryId, text: target.lemma || target.id };
    });
    db.prepare("DELETE FROM definitions WHERE entry_id = ?").run(entry.id);
    db.prepare("DELETE FROM entry_tags WHERE entry_id = ?").run(entry.id);
    db.prepare("DELETE FROM entry_sources WHERE entry_id = ?").run(entry.id);
    db.prepare("DELETE FROM entry_morphology_tables WHERE entry_id = ?").run(entry.id);
    db.prepare(`
      INSERT INTO entries(id, position, lemma, pronunciation, notes, etymology_description, morphology_mode, created_at, updated_at, sort_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        lemma = excluded.lemma,
        pronunciation = excluded.pronunciation,
        notes = excluded.notes,
        etymology_description = excluded.etymology_description,
        morphology_mode = excluded.morphology_mode,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        sort_key = excluded.sort_key
    `).run(
      entry.id,
      position,
      entry.lemma || "",
      entry.pronunciation || "",
      entry.notes || "",
      entry.etymology?.description || "",
      entry.morphologyMode,
      entry.createdAt || "",
      entry.updatedAt || "",
      normalizeText(entry.lemma),
    );

    const insertDefinition = db.prepare(`
      INSERT INTO definitions(id, entry_id, position, meaning, notes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertDefinitionTag = db.prepare(`
      INSERT INTO definition_tags(definition_id, entry_id, tag)
      VALUES (?, ?, ?)
    `);
    const insertDefinitionExample = db.prepare(`
      INSERT INTO definition_examples(definition_id, entry_id, position, item_id)
      VALUES (?, ?, ?, ?)
    `);
    (entry.definitions || []).forEach((definition, definitionIndex) => {
      insertDefinition.run(
        definition.id,
        entry.id,
        definitionIndex,
        definition.meaning || "",
        definition.note || "",
        entry.updatedAt || "",
      );
      definition.tags.forEach((tag) => {
        insertDefinitionTag.run(definition.id, entry.id, tag);
      });
      definition.examples.forEach((example, exampleIndex) => {
        insertDefinitionExample.run(definition.id, entry.id, exampleIndex, example.itemId);
      });
    });

    const insertTag = db.prepare(`
      INSERT INTO entry_tags(entry_id, tag)
      VALUES (?, ?)
    `);
    (entry.tags || []).forEach((tag) => {
      insertTag.run(entry.id, tag);
    });

    const insertSource = db.prepare(`
      INSERT INTO entry_sources(entry_id, position, source_text, target_entry_id)
      VALUES (?, ?, ?, ?)
    `);
    (entry.etymology?.sources || []).forEach((source, sourceIndex) => {
      insertSource.run(entry.id, sourceIndex, source.text, source.entryId || null);
    });

    this.entryMorphologyWriter(db)(entry);
    this.writeEntrySearchProjection(db, this.withExampleContents(db, withArrangedTags(entry, canonicalTags)), dictionary);
    if (previousLemma !== entry.lemma) {
      const incoming = db.prepare("SELECT DISTINCT entry_id AS id FROM entry_sources WHERE target_entry_id = ? AND entry_id <> ?").all(entry.id, entry.id);
      db.prepare("UPDATE entry_sources SET source_text = ? WHERE target_entry_id = ?").run(entry.lemma || entry.id, entry.id);
      incoming.forEach(({ id }) => this.writeEntrySearchProjection(db, this.getEntryFromDatabase(db, id), dictionary));
    }
    this.writeEntryMorphologySearchProjection(db, entry, dictionary);
    return registeredTagCount;
  }

  exportDictionarySnapshot(id) {
    const db = this.openDictionaryDatabase(id);
    const meta = db.prepare(`
      SELECT id, name, language, description, created_at AS createdAt, updated_at AS updatedAt
      FROM dictionary_meta
      WHERE id = ?
    `).get(id);
    if (!meta) {
      throw apiError("Dictionary not found", 404, "dictionary_not_found");
    }
    const blobs = new Map(db.prepare("SELECT module, value_json AS valueJson FROM module_blobs").all()
      .map((row) => [row.module, JSON.parse(row.valueJson)]));
    const morphologyBlob = blobs.get("morphology") || {};
    const tagRegistry = this.tagRegistryFromDatabase(db);
    const entries = this.entriesFromRows(
      db,
      db.prepare(`SELECT ${entrySelectColumns("e")} FROM entries e ORDER BY e.position ASC, e.lemma ASC, e.id ASC`).all(),
    );
    return {
      id: meta.id,
      name: meta.name,
      language: meta.language || "",
      description: meta.description || "",
      settings: blobs.get("settings") || {},
      tagRegistry,
      docs: blobs.get("docs") || {},
      corpus: {
        items: db.prepare(`
          SELECT ci.id, ci.name, ci.group_name AS "group", ci.content, ci.created_at AS createdAt, ci.updated_at AS updatedAt
          FROM corpus_items ci
          ORDER BY ${CORPUS_ITEM_ORDER_SQL}
        `).all().map((row) => ({ ...row })),
      },
      morphology: this.morphologyFromDatabase(db, morphologyBlob),
      createdAt: meta.createdAt || "",
      updatedAt: meta.updatedAt || "",
      entries: entries.map((entry) => withArrangedTags({
        ...entry,
        definitions: entry.definitions.map((definition) => ({
          ...definition,
          examples: definition.examples.map((example) => ({ itemId: example.itemId })),
        })),
      }, (tags) => arrangeTags(tags, tagRegistry))),
    };
  }

  writeDictionaryToDatabase(db, dictionary) {
    const targets = new Map((dictionary.entries || []).map((entry) => [entry.id, entry]));
    (dictionary.entries || []).forEach((entry) => {
      entry.etymology.sources = entry.etymology.sources.map((source) => {
        if (!source.entryId) return source;
        const target = targets.get(source.entryId);
        if (!target) throw apiError("Source target not found", 400, "invalid_source_target", { entryId: source.entryId });
        return { entryId: target.id, text: target.lemma || target.id };
      });
    });
    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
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
      [
        ["settings", dictionary.settings || {}],
        ["docs", dictionary.docs || {}],
        ["morphology", morphologyModuleBlob(dictionary.morphology)],
      ].forEach(([module, value]) => {
        insertBlob.run(module, JSON.stringify(value), dictionary.updatedAt || now);
      });
      this.writeMorphologyPlan(
        db,
        planMorphologyWrite(normalizeMorphology(), dictionary.morphology),
        dictionary.updatedAt || now,
        { preserveTimestamps: true },
      );
      this.writeTagRegistry(db, dictionary.tagRegistry);
      const normalizeSearchText = searchSettingsQueryOptions(dictionary.settings?.search).normalizeText;
      (dictionary.corpus?.items || []).forEach((item) => {
        this.insertCorpusItem(db, {
          ...item,
          createdAt: item.createdAt || now,
          updatedAt: item.updatedAt || now,
        }, normalizeSearchText);
      });

      const insertEntry = db.prepare(`
        INSERT INTO entries(id, position, lemma, pronunciation, notes, etymology_description, morphology_mode, created_at, updated_at, sort_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertDefinition = db.prepare(`
        INSERT INTO definitions(id, entry_id, position, meaning, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const insertDefinitionExample = db.prepare(`
        INSERT INTO definition_examples(definition_id, entry_id, position, item_id)
        VALUES (?, ?, ?, ?)
      `);
      const insertDefinitionTag = db.prepare(`
        INSERT INTO definition_tags(definition_id, entry_id, tag)
        VALUES (?, ?, ?)
      `);
      const insertTag = db.prepare(`
        INSERT INTO entry_tags(entry_id, tag)
        VALUES (?, ?)
      `);
      const insertSource = db.prepare(`
        INSERT INTO entry_sources(entry_id, position, source_text, target_entry_id)
        VALUES (?, ?, ?, ?)
      `);
      const writeMorphology = this.entryMorphologyWriter(db);

      (dictionary.entries || []).forEach((entry, entryIndex) => {
        insertEntry.run(
          entry.id,
          entryIndex,
          entry.lemma || "",
          entry.pronunciation || "",
          entry.notes || "",
          entry.etymology?.description || "",
          entry.morphologyMode,
          entry.createdAt || "",
          entry.updatedAt || "",
          normalizeText(entry.lemma),
        );
        (entry.definitions || []).forEach((definition, definitionIndex) => {
          insertDefinition.run(
            definition.id,
            entry.id,
            definitionIndex,
            definition.meaning || "",
            definition.note || "",
            entry.updatedAt || dictionary.updatedAt || now,
          );
          definition.tags.forEach((tag) => {
            insertDefinitionTag.run(definition.id, entry.id, tag);
          });
          definition.examples.forEach((example, exampleIndex) => {
            insertDefinitionExample.run(definition.id, entry.id, exampleIndex, example.itemId);
          });
        });
        (entry.tags || []).forEach((tag) => {
          insertTag.run(entry.id, tag);
        });
        (entry.etymology?.sources || []).forEach((source, sourceIndex) => {
          insertSource.run(entry.id, sourceIndex, source.text, source.entryId || null);
        });
        writeMorphology(entry);
      });

      this.rebuildEntrySearchProjection(db, dictionary);
      this.rebuildEntryMorphologySearchProjection(db, dictionary);

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  openDictionaryDatabase(id) {
    if (this.connections.has(id)) {
      return this.connections.get(id);
    }
    const { DatabaseSync } = loadSqliteModule();
    const db = new DatabaseSync(this.dictionaryPath(id));
    try {
      registerSqliteFunctions(db);
      db.exec("PRAGMA foreign_keys = ON;");
      db.exec(`PRAGMA mmap_size = ${SQLITE_MMAP_SIZE};`);
      this.applySchema(db);
    } catch (error) {
      try {
        db.close();
      } catch (closeError) {
        throw new AggregateError([error, closeError], "Database initialization and close failed");
      }
      throw error;
    }
    this.connections.set(id, db);
    return db;
  }

  applySchema(db) {
    const columns = db.prepare("PRAGMA table_info(morphology_template_tables)").all();
    if (columns.length && !columns.some(({ name }) => name === "slot_id")) {
      throw apiError("Export this dictionary as JSON with the previous version, then import it into a new database", 409, "incompatible_sqlite_schema");
    }
    db.exec(SQLITE_SCHEMA);
  }

  readIndex() {
    return this.withIndexLock(() => this.readIndexFile());
  }

  // Call only while holding the index lock; public readers use readIndex().
  async readIndexFile() {
    const index = await this.readJson(this.indexPath, this.defaultIndex);
    return {
      activeDictionaryId: index.activeDictionaryId || "",
      dictionaryIds: Array.isArray(index.dictionaryIds) ? index.dictionaryIds : [],
      uiLanguage: this.normalizeUiLanguage(index.uiLanguage),
      uiTheme: this.normalizeUiTheme(index.uiTheme),
      uiSkin: this.normalizeUiSkin(index.uiSkin),
      uiDensity: normalizeUiDensity(index.uiDensity),
    };
  }

  withIndexLock(fn) {
    const operation = this.indexQueue.then(() => fn(), () => fn());
    this.indexQueue = operation;
    return operation;
  }

  updateIndex(mutator) {
    return this.withIndexLock(async () => {
      const nextIndex = mutator(await this.readIndexFile());
      await this.writeIndexFile(nextIndex);
      return nextIndex;
    });
  }

  async readState() {
    return this.withIndexLock(async () => {
      const index = await this.readIndexFile();
      const dictionaries = [];
      for (const id of index.dictionaryIds) {
        try {
          await fs.access(this.dictionaryPath(id));
          dictionaries.push(this.dictionaryMetadataFromDatabase(id));
        } catch (error) {
          if (error.status && error.status !== 404) {
            throw error;
          }
          if (error.code && error.code !== "ENOENT") {
            throw error;
          }
        }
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

  async readJson(filePath, fallback) {
    try {
      return JSON.parse(await fs.readFile(filePath, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT" && fallback !== undefined) {
        return fallback;
      }
      throw error;
    }
  }

  // Call only while holding the index lock, including compensation writes.
  async writeIndexFile(index) {
    const temporaryPath = `${this.indexPath}.tmp`;
    const handle = await fs.open(temporaryPath, "w");
    try {
      await handle.writeFile(`${JSON.stringify(index, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporaryPath, this.indexPath);
  }

  dictionaryPath(id) {
    if (!/^dict-[a-z0-9-]+$/i.test(id)) {
      throw apiError("Invalid dictionary id", 400, "invalid_dictionary_id");
    }
    return path.join(this.dictionariesDir, `${id}.sqlite`);
  }

  close() {
    this.connections.forEach((db) => db.close());
    this.connections.clear();
    this.querySessionCache.clear();
    this.rootTopologyCache.clear();
  }

  closeDictionary(id) {
    const db = this.connections.get(id);
    if (db) {
      db.close();
      this.connections.delete(id);
    }
  }
}

function reserveDictionaryId(value) {
  const existing = String(value || "").trim();
  return existing || `dict-${crypto.randomUUID()}`;
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS dictionary_meta (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT,
  description TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS module_blobs (
  module TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0,
  lemma TEXT NOT NULL,
  pronunciation TEXT,
  notes TEXT,
  etymology_description TEXT,
  morphology_mode TEXT NOT NULL DEFAULT 'auto' CHECK(morphology_mode IN ('auto', 'manual')),
  created_at TEXT,
  updated_at TEXT,
  sort_key TEXT
);

CREATE TABLE IF NOT EXISTS definitions (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  meaning TEXT,
  notes TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS tag_registry (
  tag TEXT PRIMARY KEY,
  part_of_speech INTEGER NOT NULL,
  position INTEGER NOT NULL,
  display_label TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  UNIQUE(part_of_speech, position)
);

CREATE TABLE IF NOT EXISTS entry_tags (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag TEXT NOT NULL REFERENCES tag_registry(tag),
  PRIMARY KEY(entry_id, tag)
);

CREATE TABLE IF NOT EXISTS definition_tags (
  definition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  tag TEXT NOT NULL REFERENCES tag_registry(tag),
  PRIMARY KEY(definition_id, tag),
  FOREIGN KEY(definition_id, entry_id) REFERENCES definitions(id, entry_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS corpus_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  normalized_text TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS definition_examples (
  definition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  item_id TEXT NOT NULL REFERENCES corpus_items(id) ON DELETE RESTRICT,
  PRIMARY KEY(definition_id, item_id),
  FOREIGN KEY(definition_id, entry_id) REFERENCES definitions(id, entry_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS entry_sources (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  source_text TEXT NOT NULL,
  target_entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(entry_id, position)
);

CREATE TABLE IF NOT EXISTS entry_search_values (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  source_position INTEGER NOT NULL,
  value_type TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  PRIMARY KEY(entry_id, field, source_type, source_id, source_position, value_type)
);

CREATE TABLE IF NOT EXISTS entry_morphology_search_values (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  template_table_id TEXT NOT NULL,
  row_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  PRIMARY KEY(entry_id, template_table_id, row_id, column_id)
);

CREATE TABLE IF NOT EXISTS morphology_slots (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS morphology_template_tables (
  id TEXT PRIMARY KEY,
  slot_id TEXT NOT NULL REFERENCES morphology_slots(id),
  position INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  match_rules_json TEXT NOT NULL,
  inherits_from TEXT REFERENCES morphology_template_tables(id),
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS morphology_template_rows (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS morphology_template_columns (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS morphology_template_cells (
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  row_id TEXT NOT NULL REFERENCES morphology_template_rows(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES morphology_template_columns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('rule', 'absent', 'refer')),
  source_text TEXT,
  target_row_id TEXT REFERENCES morphology_template_rows(id),
  target_column_id TEXT REFERENCES morphology_template_columns(id),
  PRIMARY KEY(table_id, row_id, column_id),
  CHECK (
    (kind = 'rule' AND source_text IS NOT NULL AND source_text <> '' AND target_row_id IS NULL AND target_column_id IS NULL)
    OR (kind = 'absent' AND source_text IS NULL AND target_row_id IS NULL AND target_column_id IS NULL)
    OR (kind = 'refer' AND source_text IS NULL AND target_row_id IS NOT NULL AND target_column_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS entry_morphology_tables (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  template_table_id TEXT NOT NULL REFERENCES morphology_template_tables(id),
  position INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT,
  PRIMARY KEY(entry_id, template_table_id)
);

CREATE TABLE IF NOT EXISTS entry_morphology_cell_overrides (
  entry_id TEXT NOT NULL,
  template_table_id TEXT NOT NULL,
  row_id TEXT NOT NULL REFERENCES morphology_template_rows(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES morphology_template_columns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('form', 'absent')),
  value TEXT,
  PRIMARY KEY(entry_id, template_table_id, row_id, column_id),
  FOREIGN KEY(entry_id, template_table_id)
    REFERENCES entry_morphology_tables(entry_id, template_table_id) ON DELETE CASCADE,
  CHECK ((kind = 'form' AND value IS NOT NULL AND value <> '') OR (kind = 'absent' AND value IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_entries_lemma ON entries(lemma);
CREATE INDEX IF NOT EXISTS idx_entries_created_at ON entries(created_at);
CREATE INDEX IF NOT EXISTS idx_entries_updated_at ON entries(updated_at);
CREATE INDEX IF NOT EXISTS idx_entry_tags_tag_entry ON entry_tags(tag, entry_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_definitions_id_entry ON definitions(id, entry_id);
CREATE INDEX IF NOT EXISTS idx_definition_tags_tag_entry ON definition_tags(tag, entry_id);
CREATE INDEX IF NOT EXISTS idx_definition_tags_entry_tag ON definition_tags(entry_id, tag);
CREATE INDEX IF NOT EXISTS idx_entry_sources_target_entry_id ON entry_sources(target_entry_id);
CREATE INDEX IF NOT EXISTS idx_entry_search_values_field ON entry_search_values(field, entry_id);
CREATE INDEX IF NOT EXISTS idx_definitions_entry_id ON definitions(entry_id);
CREATE INDEX IF NOT EXISTS idx_definition_examples_item ON definition_examples(item_id);
CREATE INDEX IF NOT EXISTS idx_definition_examples_entry ON definition_examples(entry_id);
CREATE INDEX IF NOT EXISTS idx_corpus_items_group ON corpus_items(group_name, position);
CREATE INDEX IF NOT EXISTS idx_morphology_template_tables_slot ON morphology_template_tables(slot_id, position);
CREATE INDEX IF NOT EXISTS idx_morphology_template_tables_parent ON morphology_template_tables(inherits_from);
CREATE INDEX IF NOT EXISTS idx_morphology_template_rows_table ON morphology_template_rows(table_id, position);
CREATE INDEX IF NOT EXISTS idx_morphology_template_columns_table ON morphology_template_columns(table_id, position);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_tables_template ON entry_morphology_tables(template_table_id, entry_id);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_overrides_table ON entry_morphology_cell_overrides(template_table_id);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_overrides_row ON entry_morphology_cell_overrides(row_id);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_overrides_column ON entry_morphology_cell_overrides(column_id);
`;

module.exports = {
  SQLITE_SCHEMA,
  SqliteDictionaryRepository,
};
