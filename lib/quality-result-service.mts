import { createHash, randomUUID } from "node:crypto";
import { setImmediate as nextEventLoopTurn } from "node:timers/promises";
import { apiError } from "./api-error.mts";
import { searchSettingsQueryOptions } from "./entry-search-model.mts";
import { FeatureResultSessionCache, type FeatureSession } from "./feature-result-session-cache.mts";
import { buildQualityIssuesAsync, buildQualitySummary, qualityIssueAffectedEntryIds } from "./quality-model.mts";
import {
  QualityQueryValidationError, normalizeQualityLocationQuery, normalizeQualityQuery, qualityViewIdentity,
  type QualityItemsQuery, type QualityLocationQuery, type QualityQuery, type QualitySelector,
} from "./quality-query-model.mts";
import { encodeResultWindowCursor, resultWindowOffset, type ResultWindowContext } from "./result-window-cursor.mts";
import type { CacheStatus, SessionCacheOptions } from "./session-cache.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.js";
import type {
  DictionaryQuality, DictionaryReport, IssueWindow, ListedEntry, QualityIssue, QualityWindow, SearchSummary,
} from "./api-contract.mts";

type Repository = Pick<SqliteDictionaryRepository,
  "requireDictionary" | "querySessionGeneration" | "qualityInputRecords" | "qualityInputSettings"
  | "orderedAnalysisFeatureEntryIds" | "analysisFeatureEntrySummaries" | "dictionaryQueryContext"
>;
type Dictionary = ReturnType<Repository["dictionaryQueryContext"]>;
type Descriptor = { dictionaryId: string; generation: number; source: DictionaryQuality };
type Results = {
  resultKey: string;
  issues: QualityIssue[];
  affectedEntryIds: string[][];
  issueIndexesByEntryId: Map<string, number[]>;
  summary: DictionaryReport["summary"];
};
type EntryOrder = { ordered: string[]; searchSummary: SearchSummary | null };
type Order = EntryOrder | { indexes: number[]; searchSummary: null };
type ViewStatus = { cacheStatus: "hit" | "miss" };
type Session = FeatureSession<Results, Order, Descriptor>;
type Cache = FeatureResultSessionCache<Results, Order, Descriptor>;
type Diagnostics = { cache: CacheStatus; viewCache: ViewStatus["cacheStatus"]; elapsedMs: number };
type WindowItems = QualityWindow["items"] | IssueWindow["items"];
type WindowResult<Items extends WindowItems = WindowItems> = DictionaryReport & {
  items: Items;
  diagnostics: Diagnostics;
  view: Pick<QualityItemsQuery["view"], "itemKind" | "selector">;
  searchSummary: SearchSummary | null;
  pageInfo: QualityWindow["pageInfo"] & { windowOffset: number; limit: number };
};

const ISSUE_INDEX_BATCH_SIZE = 1024;
const EMPTY_SEARCH_QUERY = { filter: {}, search: { text: "", fields: [], fuzzyFields: [] } };

function sha256(value: string) {
  return createHash("sha256").update(String(value)).digest("base64url");
}

function qualityValidationApiError(error: unknown): never {
  if (!(error instanceof QualityQueryValidationError)) {
    throw error;
  }
  throw apiError(error.message, 400, error.code, error.details);
}

function selectorMatches(issue: QualityIssue, selector: QualitySelector) {
  return selector.group === "all" || issue[selector.group] === selector.value;
}

function entryQuery(query: QualityItemsQuery) {
  return query.view.itemKind === "entry"
    ? { filter: {}, search: query.view.search, sort: query.view.sort, page: query.page }
    : EMPTY_SEARCH_QUERY;
}

class QualityResultService {
  readonly repository: Repository;
  readonly sessionCache: Cache;
  readonly processEpoch: string;

  constructor(options: { repository: Repository; sessionCache?: Cache; sessionCacheOptions?: SessionCacheOptions; processEpoch?: string }) {
    if (!options?.repository) {
      throw new TypeError("QualityResultService requires a repository.");
    }
    this.repository = options.repository;
    this.sessionCache = options.sessionCache || new FeatureResultSessionCache(options.sessionCacheOptions);
    this.processEpoch = options.processEpoch || randomUUID();
  }

  normalizeQuery(source: unknown) {
    try {
      return normalizeQualityQuery(source);
    } catch (error) {
      return qualityValidationApiError(error);
    }
  }

  normalizeLocationQuery(source: unknown) {
    try {
      return normalizeQualityLocationQuery(source);
    } catch (error) {
      return qualityValidationApiError(error);
    }
  }

  // UI language, selectors, search, sort and windows stay out of the base
  // identity, so every view of one generation shares one rule run. Sessions
  // live only in this process, so rule changes need no version in the identity.
  sessionDescriptor(id: string, generation: number, source: DictionaryQuality): Descriptor {
    return {
      dictionaryId: id,
      generation,
      source,
    };
  }

  // The input read stays one synchronous block so it sees one consistent
  // database state; rule evaluation and indexing yield between batches.
  async buildSession(id: string, descriptor: Descriptor): Promise<Results> {
    const records = this.repository.qualityInputRecords(id);
    const settings = this.repository.qualityInputSettings(id);
    const ruleIssues = await buildQualityIssuesAsync(records, settings, nextEventLoopTurn);
    // Cycle issues share one params object per cycle; hash each object once.
    const paramsDigests = new Map<QualityIssue["params"], string>();
    const paramsDigest = (params: QualityIssue["params"]) => {
      const current = paramsDigests.get(params);
      if (current !== undefined) return current;
      const digest = sha256(JSON.stringify(params));
      paramsDigests.set(params, digest);
      return digest;
    };
    const issues: QualityIssue[] = [];
    const affectedEntryIds: string[][] = [];
    const issueIndexesByEntryId = new Map<string, number[]>();
    for (let index = 0; index < ruleIssues.length; index += 1) {
      const issue = ruleIssues[index];
      issues.push({
        id: sha256(JSON.stringify([
          issue.code,
          issue.entryId,
          paramsDigest(issue.params),
        ])),
        code: issue.code,
        severity: issue.severity,
        module: issue.module,
        entryId: issue.entryId,
        params: issue.params,
      });
      const entryIds = qualityIssueAffectedEntryIds(issue);
      affectedEntryIds.push(entryIds);
      entryIds.forEach((entryId) => {
        const current = issueIndexesByEntryId.get(entryId);
        if (current) current.push(index);
        else issueIndexesByEntryId.set(entryId, [index]);
      });
      if (index % ISSUE_INDEX_BATCH_SIZE === ISSUE_INDEX_BATCH_SIZE - 1) {
        await nextEventLoopTurn();
      }
    }
    return {
      resultKey: sha256(JSON.stringify(descriptor)),
      issues,
      affectedEntryIds,
      issueIndexesByEntryId,
      summary: buildQualitySummary(ruleIssues, records.length),
    };
  }

  async currentSession(id: string, source: DictionaryQuality) {
    while (true) {
      const generation = this.repository.querySessionGeneration(id);
      const descriptor = this.sessionDescriptor(id, generation, source);
      const cached = await this.sessionCache.getOrCreate({
        descriptor,
        build: () => this.buildSession(id, descriptor),
        isCurrent: () => this.repository.querySessionGeneration(id) === generation,
      });
      if (cached.session.generation === this.repository.querySessionGeneration(id)) {
        return cached;
      }
    }
  }

  normalizeRuntimeSearch(query: QualityItemsQuery, dictionary: Dictionary) {
    if (query.view.itemKind !== "entry") return;
    const runtime = searchSettingsQueryOptions(dictionary.settings?.search);
    query.view.search.rawText = query.view.search.text;
    query.view.search.text = runtime.normalizeText(query.view.search.text);
  }

  orderedView(id: string, session: Session, query: QualityLocationQuery): EntryOrder & ViewStatus;
  orderedView(id: string, session: Session, query: QualityItemsQuery): Order & ViewStatus;
  orderedView(id: string, session: Session, query: QualityItemsQuery): Order & ViewStatus {
    const key = JSON.stringify(qualityViewIdentity(query));
    const cached = this.sessionCache.getView(session, key);
    if (cached) return { ...cached, cacheStatus: "hit" };
    const { selector } = query.view;
    let view: Order;
    if (query.view.itemKind === "issue") {
      const orderedIndexes: number[] = [];
      session.issues.forEach((issue, index) => {
        if (selectorMatches(issue, selector)) {
          orderedIndexes.push(index);
        }
      });
      view = { indexes: orderedIndexes, searchSummary: null };
    } else {
      const candidateIds = new Set<string>();
      session.issues.forEach((issue, index) => {
        if (selectorMatches(issue, selector)) {
          session.affectedEntryIds[index].forEach((entryId) => candidateIds.add(entryId));
        }
      });
      const result = this.repository.orderedAnalysisFeatureEntryIds(id, candidateIds, entryQuery(query));
      view = { ordered: result.orderedIds, searchSummary: result.searchSummary };
    }
    this.sessionCache.setView(session, key, view);
    return { ...view, cacheStatus: "miss" };
  }

  prepareCursor(id: string, session: Session, query: QualityItemsQuery) {
    const context: ResultWindowContext = {
      processEpoch: this.processEpoch,
      generation: session.generation,
      descriptorDigest: sha256(JSON.stringify({
        dictionaryId: id,
        generation: session.generation,
        resultKey: session.resultKey,
        view: qualityViewIdentity(query),
      })),
    };
    query.page.offset = resultWindowOffset(query.page, context);
    return context;
  }

  responseItems(id: string, dictionary: Dictionary, session: Session, view: EntryOrder, query: QualityLocationQuery): QualityWindow["items"];
  responseItems(id: string, dictionary: Dictionary, session: Session, view: Order, query: QualityItemsQuery): WindowItems;
  responseItems(id: string, dictionary: Dictionary, session: Session, view: Order, query: QualityItemsQuery): WindowItems {
    const { offset, limit } = query.page;
    if ("indexes" in view) {
      const pageIssues = view.indexes.slice(offset, offset + limit).map(index => session.issues[index]);
      const summaries: ListedEntry[] = this.repository.analysisFeatureEntrySummaries(
        id, pageIssues.map(issue => issue.entryId), entryQuery(query), dictionary,
      );
      const summaryById = new Map(summaries.map(entry => [entry.id, entry]));
      return pageIssues.map(issue => ({
        issue,
        entry: issue.entryId ? summaryById.get(issue.entryId)! : null,
      }));
    }
    const summaries: ListedEntry[] = this.repository.analysisFeatureEntrySummaries(
      id, view.ordered.slice(offset, offset + limit), entryQuery(query), dictionary,
    );
    return summaries.map((entry) => ({
      entry,
      issues: session.issueIndexesByEntryId.get(entry.id)!
        .map((index) => session.issues[index])
        .filter((issue) => selectorMatches(issue, query.view.selector)),
    }));
  }

  baseResponse(id: string, session: Session, query: QualityQuery): DictionaryReport {
    return {
      dictionaryId: id,
      generation: session.generation,
      resultKey: session.resultKey,
      source: query.source,
      summary: session.summary,
    };
  }

  windowResponse<Items extends WindowItems>(
    id: string, session: Session, query: QualityItemsQuery, view: Order, items: Items,
    context: ResultWindowContext, diagnostics: Diagnostics,
  ): WindowResult<Items> {
    const offset = query.page.offset;
    const nextOffset = offset + items.length;
    const total = "indexes" in view ? view.indexes.length : view.ordered.length;
    const hasMore = nextOffset < total;
    return {
      ...this.baseResponse(id, session, query),
      view: {
        itemKind: query.view.itemKind,
        selector: query.view.selector,
      },
      searchSummary: view.searchSummary,
      items,
      pageInfo: {
        total,
        limit: query.page.limit,
        windowOffset: offset,
        nextCursor: hasMore ? encodeResultWindowCursor(context, nextOffset) : "",
        windowCursor: encodeResultWindowCursor(context, 0),
        hasMore,
      },
      diagnostics,
    };
  }

  async query(id: string, body: unknown = {}): Promise<
    (DictionaryReport & { diagnostics: Pick<Diagnostics, "cache" | "elapsedMs"> }) | WindowResult
  > {
    const startedAt = Date.now();
    const query = this.normalizeQuery(body);
    await this.repository.requireDictionary(id);
    const cached = await this.currentSession(id, query.source);
    if (query.responseMode === "summary") {
      return {
        ...this.baseResponse(id, cached.session, query),
        diagnostics: {
          cache: cached.cacheStatus,
          elapsedMs: Math.max(0, Date.now() - startedAt),
        },
      };
    }
    const dictionary = this.repository.dictionaryQueryContext(id);
    this.normalizeRuntimeSearch(query, dictionary);
    const context = this.prepareCursor(id, cached.session, query);
    const view = this.orderedView(id, cached.session, query);
    const items = this.responseItems(id, dictionary, cached.session, view, query);
    if (cached.session.generation !== this.repository.querySessionGeneration(id)) {
      return this.query(id, body);
    }
    return this.windowResponse(id, cached.session, query, view, items, context, {
      cache: cached.cacheStatus,
      viewCache: view.cacheStatus,
      elapsedMs: Math.max(0, Date.now() - startedAt),
    });
  }

  async location(id: string, body: unknown = {}): Promise<WindowResult<QualityWindow["items"]> & {
    location: { found: boolean; index: number; windowIndex: number; windowOffset: number };
  }> {
    const startedAt = Date.now();
    const query = this.normalizeLocationQuery(body);
    await this.repository.requireDictionary(id);
    const cached = await this.currentSession(id, query.source);
    const dictionary = this.repository.dictionaryQueryContext(id);
    this.normalizeRuntimeSearch(query, dictionary);
    const context = this.prepareCursor(id, cached.session, query);
    const view = this.orderedView(id, cached.session, query);
    const index = view.ordered.indexOf(query.entryId);
    const found = index >= 0;
    const windowOffset = found ? Math.floor(index / query.page.limit) * query.page.limit : 0;
    query.page.offset = windowOffset;
    const items = found
      ? this.responseItems(id, dictionary, cached.session, view, query)
      : [];
    if (cached.session.generation !== this.repository.querySessionGeneration(id)) {
      return this.location(id, body);
    }
    return {
      ...this.windowResponse(id, cached.session, query, view, items, context, {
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
  QualityResultService,
};
