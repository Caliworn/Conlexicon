import { createHash, randomUUID } from "node:crypto";
import { setImmediate as nextEventLoopTurn } from "node:timers/promises";
import { apiError } from "./api-error.mts";
import { searchSettingsQueryOptions } from "./entry-search-model.mts";
import {
  FeatureResultQueryValidationError, FEATURE_RESULT_SOURCE_TYPE, featureResultViewIdentity,
  IPA_DISTRIBUTION_SOURCE_TYPE, MORPHOLOGY_ANALYSIS_SOURCE_TYPE,
  normalizeFeatureResultLocationQuery, normalizeFeatureResultQuery,
  type FeatureItemsQuery, type FeatureQuery, type FeatureSelectors,
} from "./feature-result-query-model.mts";
import { FeatureResultSessionCache, type FeatureSession } from "./feature-result-session-cache.mts";
import { encodeResultWindowCursor, resultWindowOffset, type ResultWindowContext } from "./result-window-cursor.mts";
import {
  buildIpaDistributionResult, ipaDistributionItemFeature, ipaDistributionRecordMatches,
  normalizeIpaDistributionSettings, type DistributionRecord,
} from "./ipa-distribution-feature.mts";
import { normalizeIpaSettings } from "./ipa-model.mts";
import {
  buildMorphologyAnalysisResult, morphologyAnalysisItemFeature, morphologyAnalysisRecordMatches,
  type MorphologyAnalysisRecord,
} from "./morphology-analysis-feature.mts";
import { createSimpleIpaEngine, type PhonologyEngine } from "./phonology-engine.mts";
import { isPlainRecord } from "./plain-record.mts";
import type { CacheStatus, SessionCacheOptions } from "./session-cache.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.js";
import type {
  FeatureSource, FeatureSummaries, FeatureReport, ListedEntry, SearchSummary, WindowResponse,
} from "./api-contract.mts";

type Repository = Pick<SqliteDictionaryRepository,
  "querySessionGeneration" | "dictionaryQueryContext" | "analysisFeatureEntryRecords"
  | "ipaDistributionFeatureInput" | "morphologyAnalysisFeatureInput"
  | "orderedAnalysisFeatureEntryIds" | "analysisFeatureEntrySummaries"
>;
type Dictionary = ReturnType<Repository["dictionaryQueryContext"]>;
type Source = FeatureSource["type"];
type SourceProfile = { settingsDigest?: string; engine?: { id: string; version: string } };
type Descriptor = SourceProfile & { dictionaryId: string; generation: number; source: FeatureSource };
type PronunciationEntry = { id: string; lemma: string; pronunciation: string };
type Outcome = typeof OUTCOME_KEYS[number];
type Comparison = { outcome: Outcome; generated: string; diagnostics: unknown[] };
interface Records {
  ipaAutoCompare: Comparison;
  ipaDistribution: DistributionRecord;
  morphologyAnalysis: MorphologyAnalysisRecord;
}
interface Features {
  ipaAutoCompare: Comparison;
  ipaDistribution: ReturnType<typeof ipaDistributionItemFeature>;
  morphologyAnalysis: ReturnType<typeof morphologyAnalysisItemFeature>;
}
type Results = {
  [S in Source]: {
    resultKey: string;
    summary: FeatureSummaries[S];
    recordsById: Map<string, Records[S]>;
  } & (S extends "morphologyAnalysis" ? { tableIds: Set<string> } : object)
};
interface SourceAdapter<S extends Source> {
  descriptor(dictionary: Dictionary): SourceProfile;
  build(dictionary: Dictionary, descriptor: Descriptor): Promise<Results[S]>;
  validateView?(session: Results[S], view: FeatureSelectors[S]): void;
  recordMatches(record: Records[S], view: FeatureSelectors[S]): boolean;
  itemFeature(record: Records[S], view: FeatureSelectors[S]): Features[S];
}
type Adapters = { [S in Source]: SourceAdapter<S> };
type Order = { orderedIds: string[]; searchSummary: SearchSummary | null };
type Session = FeatureSession<Results[Source], Order, Descriptor>;
type Cache = FeatureResultSessionCache<Results[Source], Order, Descriptor>;
type Diagnostics = { cache: CacheStatus; elapsedMs: number };
type WindowDiagnostics = Diagnostics & { viewCache: "hit" | "miss" };
type Summary = FeatureReport<FeatureSource> & { diagnostics: Diagnostics };
type Item = { entry: ListedEntry; feature: Features[Source] };
type WindowResult = Summary & WindowResponse<Item> & {
  diagnostics: WindowDiagnostics;
  pageInfo: { limit: number; windowOffset: number };
};

const OUTCOME_KEYS = [
  "exactMatch",
  "normalizedOnlyMatch",
  "mismatch",
  "unavailable",
  "failed",
] as const;
const VIEW_OUTCOMES: Record<FeatureSelectors["ipaAutoCompare"]["category"], ReadonlySet<Outcome>> = {
  match: new Set(["exactMatch"]),
  looseMismatch: new Set(["mismatch"]),
  strictMismatch: new Set(["normalizedOnlyMatch", "mismatch"]),
};

function sha256(value: string) {
  return createHash("sha256").update(String(value)).digest("base64url");
}

function stableDiagnostic(code: string, details?: unknown) {
  return {
    code,
    ...(details === undefined ? {} : { details }),
  };
}

function featureValidationApiError(error: unknown): never {
  if (!(error instanceof FeatureResultQueryValidationError)) {
    throw error;
  }
  throw apiError(error.message, 400, error.code, error.details);
}

function normalizeFeatureRecordResult(result: unknown): Comparison | { outcome: ""; generated: string; diagnostics: unknown[] } {
  if (!isPlainRecord(result)) {
    return {
      outcome: "failed",
      generated: "",
      diagnostics: [stableDiagnostic("invalid_phonology_engine_result")],
    };
  }
  if (result.status === "unavailable") {
    return {
      outcome: "unavailable",
      generated: "",
      diagnostics: Array.isArray(result.diagnostics) ? result.diagnostics : [],
    };
  }
  const generated = String(result.primary || "");
  if (result.status !== "generated" || !generated.trim()) {
    return {
      outcome: "failed",
      generated: "",
      diagnostics: [stableDiagnostic("invalid_phonology_engine_result")],
    };
  }
  return {
    outcome: "",
    generated,
    diagnostics: Array.isArray(result.diagnostics) ? result.diagnostics : [],
  };
}

class AnalysisFeatureService {
  readonly repository: Repository;
  readonly engine: PhonologyEngine;
  readonly sessionCache: Cache;
  readonly processEpoch: string;
  readonly sourceAdapters: Adapters;

  constructor(options: {
    repository: Repository;
    engine?: PhonologyEngine;
    sessionCache?: Cache;
    sessionCacheOptions?: SessionCacheOptions;
    processEpoch?: string;
  }) {
    if (!options?.repository) {
      throw new TypeError("AnalysisFeatureService requires a repository.");
    }
    this.repository = options.repository;
    this.engine = options.engine || createSimpleIpaEngine();
    this.sessionCache = options.sessionCache || new FeatureResultSessionCache(options.sessionCacheOptions);
    this.processEpoch = options.processEpoch || randomUUID();
    this.sourceAdapters = this.createSourceAdapters();
  }

  normalizeQuery(source: unknown) {
    try {
      return normalizeFeatureResultQuery(source);
    } catch (error) {
      return featureValidationApiError(error);
    }
  }

  normalizeLocationQuery(source: unknown) {
    try {
      return normalizeFeatureResultLocationQuery(source);
    } catch (error) {
      return featureValidationApiError(error);
    }
  }

  createSourceAdapters(): Adapters {
    return {
      [FEATURE_RESULT_SOURCE_TYPE]: {
        descriptor: (dictionary) => ({
          engine: {
            id: String(this.engine.id || "unknown"),
            version: String(this.engine.version || "unknown"),
          },
          settingsDigest: sha256(JSON.stringify(normalizeIpaSettings(dictionary.settings?.ipa))),
        }),
        build: (dictionary, descriptor) => this.buildIpaAutoCompareSession(dictionary, descriptor),
        recordMatches: (record, view) => VIEW_OUTCOMES[view.category].has(record.outcome),
        itemFeature: (record) => record,
      },
      [IPA_DISTRIBUTION_SOURCE_TYPE]: {
        descriptor: (dictionary) => ({
          settingsDigest: sha256(JSON.stringify(normalizeIpaDistributionSettings(dictionary.settings?.ipa))),
        }),
        build: (dictionary, descriptor) => this.buildIpaDistributionSession(dictionary, descriptor),
        recordMatches: (record, view) => ipaDistributionRecordMatches(record, view.category, view.value),
        itemFeature: (record, view) => ipaDistributionItemFeature(record, view.category, view.value),
      },
      [MORPHOLOGY_ANALYSIS_SOURCE_TYPE]: {
        descriptor: () => ({}),
        build: (dictionary, descriptor) => this.buildMorphologyAnalysisSession(dictionary, descriptor),
        validateView: (session, view) => {
          if ((view.category === "table" || view.category === "overrideTable") && !session.tableIds.has(view.value)) {
            throw apiError("Unknown morphology analysis target", 400, "invalid_feature_result_value", {
              category: view.category,
              value: view.value,
            });
          }
        },
        recordMatches: morphologyAnalysisRecordMatches,
        itemFeature: morphologyAnalysisItemFeature,
      },
    };
  }

  sourceAdapter<S extends Source>(source: { type: S }): SourceAdapter<S> {
    if (!Object.hasOwn(this.sourceAdapters, source.type)) {
      throw apiError("Unsupported feature result source", 400, "unsupported_feature_result_source", {
        type: source.type,
      });
    }
    return this.sourceAdapters[source.type];
  }

  sessionDescriptor(dictionary: Dictionary, generation: number, source: FeatureSource): Descriptor {
    return {
      dictionaryId: dictionary.id,
      generation,
      source,
      ...this.sourceAdapter(source).descriptor(dictionary),
    };
  }

  async buildIpaAutoCompareSession(dictionary: Dictionary, descriptor: Descriptor): Promise<Results["ipaAutoCompare"]> {
    const records: PronunciationEntry[] = this.repository.analysisFeatureEntryRecords(dictionary.id);
    const recordsById = new Map<string, Comparison>();
    const outcomeCounts = Object.fromEntries(OUTCOME_KEYS.map((key) => [key, 0]));
    const profile = {
      ipaSettings: normalizeIpaSettings(dictionary.settings?.ipa),
    };

    for (let index = 0; index < records.length; index += 1) {
      const entry = records[index];
      let feature: Comparison;
      try {
        const result = normalizeFeatureRecordResult(await this.engine.generate({
          input: {
            orthography: entry.lemma || "",
          },
          profile,
        }));
        if (result.outcome) {
          feature = result;
        } else {
          const comparison = await this.engine.compare({
            generated: result.generated,
            observed: entry.pronunciation || "",
            profile,
          });
          if (!comparison || typeof comparison.exact !== "boolean" || typeof comparison.equivalent !== "boolean") {
            feature = {
              outcome: "failed",
              generated: result.generated,
              diagnostics: [stableDiagnostic("invalid_phonology_engine_comparison")],
            };
          } else {
            feature = {
              ...result,
              outcome: comparison.exact ? "exactMatch" : comparison.equivalent ? "normalizedOnlyMatch" : "mismatch",
            };
          }
        }
      } catch (error) {
        feature = {
          outcome: "failed",
          generated: "",
          diagnostics: [stableDiagnostic("phonology_engine_failed", {
            cause: String(isPlainRecord(error) ? error.code || error.name || "unknown" : "unknown"),
          })],
        };
      }
      outcomeCounts[feature.outcome] += 1;
      recordsById.set(entry.id, feature);
      if (index > 0 && index % 128 === 0) {
        await nextEventLoopTurn();
      }
    }

    const summary = {
      inputEntryCount: records.length,
      outcomes: OUTCOME_KEYS.map((key) => ({ key, entryCount: outcomeCounts[key] })),
      views: Object.entries(VIEW_OUTCOMES).map(([key, outcomes]) => ({
        key,
        entryCount: [...outcomes].reduce((total, outcome) => total + outcomeCounts[outcome], 0),
      })),
    };
    return {
      resultKey: sha256(JSON.stringify(descriptor)),
      recordsById,
      summary,
    };
  }

  async buildIpaDistributionSession(dictionary: Dictionary, descriptor: Descriptor): Promise<Results["ipaDistribution"]> {
    const input = this.repository.ipaDistributionFeatureInput(dictionary.id);
    const result = await buildIpaDistributionResult(
      input.records,
      dictionary.settings?.ipa,
      {
        dictionaryEntryCount: input.dictionaryEntryCount,
        yieldControl: nextEventLoopTurn,
      },
    );
    return {
      resultKey: sha256(JSON.stringify(descriptor)),
      ...result,
    };
  }

  async buildMorphologyAnalysisSession(dictionary: Dictionary, descriptor: Descriptor): Promise<Results["morphologyAnalysis"]> {
    const result = await buildMorphologyAnalysisResult(
      this.repository.morphologyAnalysisFeatureInput(dictionary.id),
      { yieldControl: nextEventLoopTurn },
    );
    return {
      resultKey: sha256(JSON.stringify(descriptor)),
      ...result,
    };
  }

  async buildSession(dictionary: Dictionary, descriptor: Descriptor) {
    return this.sourceAdapter(descriptor.source).build(dictionary, descriptor);
  }

  async currentSession(id: string, source: FeatureSource) {
    while (true) {
      const generation = this.repository.querySessionGeneration(id);
      const dictionary = this.repository.dictionaryQueryContext(id);
      if (generation !== this.repository.querySessionGeneration(id)) {
        continue;
      }
      const descriptor = this.sessionDescriptor(dictionary, generation, source);
      const cached = await this.sessionCache.getOrCreate({
        descriptor,
        build: () => this.buildSession(dictionary, descriptor),
        isCurrent: () => this.repository.querySessionGeneration(id) === generation,
      });
      if (cached.session.generation === this.repository.querySessionGeneration(id)) {
        return {
          ...cached,
          dictionary,
        };
      }
    }
  }

  normalizeRuntimeSearch(query: FeatureItemsQuery, dictionary: Dictionary) {
    const runtime = searchSettingsQueryOptions(dictionary.settings?.search);
    query.view.search.rawText = query.view.search.text;
    query.view.search.text = runtime.normalizeText(query.view.search.text);
    return query;
  }

  viewCacheKey(query: FeatureItemsQuery) {
    return JSON.stringify(featureResultViewIdentity(query));
  }

  orderedViewIds(dictionary: Dictionary, session: Session, query: FeatureItemsQuery): Order & { cacheStatus: "hit" | "miss" } {
    const adapter = this.sourceAdapter(query.source);
    adapter.validateView?.(session, query.view);
    const key = this.viewCacheKey(query);
    const cached = this.sessionCache.getView(session, key);
    if (cached) return { ...cached, cacheStatus: "hit" };
    const candidateIds = new Set<string>();
    session.recordsById.forEach((record, entryId) => {
      if (adapter.recordMatches(record, query.view)) {
        candidateIds.add(entryId);
      }
    });
    const result: Order = this.repository.orderedAnalysisFeatureEntryIds(
      dictionary.id,
      candidateIds,
      {
        filter: {},
        search: query.view.search,
        sort: query.view.sort,
        page: query.page,
      },
    );
    this.sessionCache.setView(session, key, result);
    return { ...result, cacheStatus: "miss" };
  }

  cursorDigest(dictionary: Dictionary, generation: number, session: Session, query: FeatureItemsQuery) {
    return sha256(JSON.stringify({
      dictionaryId: dictionary.id,
      generation,
      resultKey: session.resultKey,
      view: featureResultViewIdentity(query),
    }));
  }

  prepareCursor(dictionary: Dictionary, session: Session, query: FeatureItemsQuery) {
    const generation = session.generation;
    const context: ResultWindowContext = {
      processEpoch: this.processEpoch,
      generation,
      descriptorDigest: this.cursorDigest(dictionary, generation, session, query),
    };
    query.page.offset = resultWindowOffset(query.page, context);
    return context;
  }

  responseItems(dictionary: Dictionary, session: Session, orderedIds: string[], query: FeatureItemsQuery, offset: number): Item[] {
    const pageIds = orderedIds.slice(offset, offset + query.page.limit);
    const entries: ListedEntry[] = this.repository.analysisFeatureEntrySummaries(
      dictionary.id,
      pageIds,
      {
        filter: {},
        search: query.view.search,
        sort: query.view.sort,
        page: query.page,
      },
      dictionary,
    );
    const adapter = this.sourceAdapter(query.source);
    return entries.map((entry) => {
      // The order was built only from matching records in this same session.
      const record = session.recordsById.get(entry.id)!;
      return {
        entry,
        feature: adapter.itemFeature(record, query.view),
      };
    });
  }

  baseResponse(
    dictionary: Dictionary, session: Session, query: FeatureItemsQuery, view: Order, items: Item[],
    context: ResultWindowContext, diagnostics: WindowDiagnostics,
  ): WindowResult {
    const offset = query.page.offset;
    const nextOffset = offset + items.length;
    const hasMore = nextOffset < view.orderedIds.length;
    return {
      dictionaryId: dictionary.id,
      generation: session.generation,
      resultKey: session.resultKey,
      source: query.source,
      summary: session.summary,
      searchSummary: view.searchSummary,
      items,
      pageInfo: {
        total: view.orderedIds.length,
        limit: query.page.limit,
        windowOffset: offset,
        nextCursor: hasMore ? encodeResultWindowCursor(context, nextOffset) : "",
        windowCursor: encodeResultWindowCursor(context, 0),
        hasMore,
      },
      diagnostics,
    };
  }

  summaryResponse(dictionary: Dictionary, session: Session, query: FeatureQuery, diagnostics: Diagnostics): Summary {
    return {
      dictionaryId: dictionary.id,
      generation: session.generation,
      resultKey: session.resultKey,
      source: query.source,
      summary: session.summary,
      diagnostics,
    };
  }

  async query(id: string, source: unknown = {}): Promise<Summary | WindowResult> {
    const startedAt = Date.now();
    const query = this.normalizeQuery(source);
    const cached = await this.currentSession(id, query.source);
    const dictionary = cached.dictionary;
    if (cached.session.generation !== this.repository.querySessionGeneration(id)) {
      return this.query(id, source);
    }
    if (query.responseMode === "summary") {
      return this.summaryResponse(dictionary, cached.session, query, {
        cache: cached.cacheStatus,
        elapsedMs: Math.max(0, Date.now() - startedAt),
      });
    }
    this.normalizeRuntimeSearch(query, dictionary);
    const context = this.prepareCursor(dictionary, cached.session, query);
    const view = this.orderedViewIds(dictionary, cached.session, query);
    const items = this.responseItems(dictionary, cached.session, view.orderedIds, query, query.page.offset);
    if (cached.session.generation !== this.repository.querySessionGeneration(id)) {
      return this.query(id, source);
    }
    return this.baseResponse(dictionary, cached.session, query, view, items, context, {
      cache: cached.cacheStatus,
      viewCache: view.cacheStatus,
      elapsedMs: Math.max(0, Date.now() - startedAt),
    });
  }

  async location(id: string, source: unknown = {}): Promise<WindowResult & {
    location: { found: boolean; index: number; windowIndex: number; windowOffset: number };
  }> {
    const startedAt = Date.now();
    const query = this.normalizeLocationQuery(source);
    const cached = await this.currentSession(id, query.source);
    const dictionary = cached.dictionary;
    this.normalizeRuntimeSearch(query, dictionary);
    if (cached.session.generation !== this.repository.querySessionGeneration(id)) {
      return this.location(id, source);
    }
    const context = this.prepareCursor(dictionary, cached.session, query);
    const view = this.orderedViewIds(dictionary, cached.session, query);
    const index = view.orderedIds.indexOf(query.entryId);
    const found = index >= 0;
    const windowOffset = found
      ? Math.floor(index / query.page.limit) * query.page.limit
      : 0;
    query.page.offset = windowOffset;
    const items = found
      ? this.responseItems(dictionary, cached.session, view.orderedIds, query, windowOffset)
      : [];
    if (cached.session.generation !== this.repository.querySessionGeneration(id)) {
      return this.location(id, source);
    }
    return {
      ...this.baseResponse(dictionary, cached.session, query, view, items, context, {
        cache: cached.cacheStatus,
        viewCache: view.cacheStatus,
        elapsedMs: Math.max(0, Date.now() - startedAt),
      }),
      location: {
        found,
        index: found ? index : -1,
        windowIndex: found ? Math.floor(index / query.page.limit) : -1,
        windowOffset,
      },
    };
  }
}

export {
  AnalysisFeatureService,
  OUTCOME_KEYS,
  VIEW_OUTCOMES,
};
