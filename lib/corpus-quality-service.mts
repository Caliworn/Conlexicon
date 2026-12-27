import { setImmediate as nextEventLoopTurn } from "node:timers/promises";
import { apiError } from "./api-error.mts";
import { FeatureResultSessionCache, type FeatureSession } from "./feature-result-session-cache.mts";
import { isPlainRecord } from "./plain-record.mts";
import { CORPUS_QUALITY_CODES, buildCorpusQualityIssuesAsync, buildCorpusQualitySummary } from "./quality-model.mts";
import type { CorpusIssueCode, CorpusQualityIssue } from "./quality-model.mts";
import type { CorpusQuality, CorpusReport, CorpusText, CorpusWindow } from "./api-contract.mts";
import type { SessionCacheOptions } from "./session-cache.mts";
import type { SqliteDictionaryRepository } from "./sqlite-dictionary-repository.mts";

type Repository = Pick<SqliteDictionaryRepository, "requireDictionary" | "querySessionGeneration" | "corpusQualityInput">;
type CorpusRow = CorpusText & { id: string };
type Selector = { group: "all" } | { group: "code"; value: CorpusIssueCode };
type Query = { source: CorpusQuality } & (
  { responseMode: "summary" }
  | { responseMode: "items"; view: { itemKind: "corpusItem"; selector: Selector }; page: { offset: number; limit: number } }
);
type Results = {
  summary: CorpusReport["summary"];
  affectedItems: { item: CorpusRow; issues: CorpusQualityIssue[] }[];
};
type Descriptor = { dictionaryId: string; generation: number; source: CorpusQuality };
type Session = FeatureSession<Results, number[], Descriptor>;
type Cache = FeatureResultSessionCache<Results, number[], Descriptor>;

const CORPUS_QUALITY_SOURCE: CorpusQuality = Object.freeze({ type: "corpusQuality", version: 1, options: {} });
const PAGE_LIMIT_DEFAULT = 100;
const PAGE_LIMIT_MAX = 200;

function invalid(message: string, code: string, details?: unknown) {
  return apiError(message, 400, code, details);
}

function normalizeSource(source: unknown) {
  if (!isPlainRecord(source) || source.type !== CORPUS_QUALITY_SOURCE.type) {
    throw invalid("Unsupported quality source", "unsupported_quality_source", { type: isPlainRecord(source) ? source.type : undefined });
  }
  if (Number(source.version) !== CORPUS_QUALITY_SOURCE.version) {
    throw invalid("Unsupported quality source version", "invalid_quality_source_version", { type: source.type, version: source.version });
  }
  if (source.options !== undefined && (!isPlainRecord(source.options) || Object.keys(source.options).length)) {
    throw invalid("Unsupported quality source options", "invalid_quality_source_options");
  }
  return CORPUS_QUALITY_SOURCE;
}

function normalizeSelector(selector: unknown = { group: "all" }): Selector {
  if (!isPlainRecord(selector)) {
    throw invalid("Invalid quality selector", "invalid_quality_selector");
  }
  if ((selector.group ?? "all") === "all" && selector.value === undefined) {
    return { group: "all" };
  }
  if (selector.group === "code") {
    const value = CORPUS_QUALITY_CODES.find(code => code === selector.value);
    if (value) return { group: "code", value };
  }
  throw invalid("Unsupported quality selector", "invalid_quality_selector", { group: selector.group, value: selector.value });
}

function normalizePage(page: unknown = {}) {
  if (!isPlainRecord(page)) {
    throw invalid("Invalid quality page", "invalid_entry_query_limit");
  }
  const limit = page.limit === undefined ? PAGE_LIMIT_DEFAULT : Number(page.limit);
  const offset = page.offset === undefined ? 0 : Number(page.offset);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > PAGE_LIMIT_MAX) {
    throw invalid("Quality page limit is out of range", "invalid_entry_query_limit", { limit: page.limit });
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw invalid("Quality page offset is invalid", "invalid_query_window_offset", { offset: page.offset });
  }
  return { limit, offset };
}

function normalizeQuery(body: unknown): Query {
  if (!isPlainRecord(body)) {
    throw invalid("Invalid quality query payload", "invalid_quality_query_payload");
  }
  const source = normalizeSource(body.source);
  const responseMode = body.responseMode ?? "items";
  if (responseMode === "summary") {
    if (body.view !== undefined || body.page !== undefined) {
      throw invalid("Summary quality queries do not accept view or page", "invalid_quality_summary_request");
    }
    return { source, responseMode };
  }
  if (responseMode !== "items") {
    throw invalid("Unsupported quality response mode", "invalid_quality_response_mode", { responseMode });
  }
  const view = isPlainRecord(body.view) ? body.view : {};
  if (view.itemKind !== "corpusItem") {
    throw invalid("Unsupported quality item kind", "invalid_quality_item_kind", { itemKind: view.itemKind });
  }
  return {
    source,
    responseMode,
    view: { itemKind: "corpusItem", selector: normalizeSelector(view.selector) },
    page: normalizePage(body.page),
  };
}

// Gloss checks over every corpus item, separate from the entry checks: one
// rule run per dictionary generation, windows of affected items in list order.
class CorpusQualityService {
  readonly repository: Repository;
  readonly sessionCache: Cache;

  constructor(options: { repository: Repository; sessionCache?: Cache; sessionCacheOptions?: SessionCacheOptions }) {
    if (!options?.repository) {
      throw new TypeError("CorpusQualityService requires a repository.");
    }
    this.repository = options.repository;
    this.sessionCache = options.sessionCache || new FeatureResultSessionCache(options.sessionCacheOptions);
  }

  async buildSession(id: string): Promise<Results> {
    const items: CorpusRow[] = this.repository.corpusQualityInput(id);
    const issues = await buildCorpusQualityIssuesAsync(items, nextEventLoopTurn);
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const issuesByItemId = new Map<string, CorpusQualityIssue[]>();
    issues.forEach(issue => {
      const current = issuesByItemId.get(issue.itemId);
      if (current) current.push(issue);
      else issuesByItemId.set(issue.itemId, [issue]);
    });
    return {
      summary: buildCorpusQualitySummary(issues, items.length),
      affectedItems: [...issuesByItemId].map(([itemId, issues]) => ({ item: itemsById.get(itemId)!, issues })),
    };
  }

  async currentSession(id: string) {
    while (true) {
      const generation = this.repository.querySessionGeneration(id);
      const descriptor = { dictionaryId: id, generation, source: CORPUS_QUALITY_SOURCE };
      const cached = await this.sessionCache.getOrCreate({
        descriptor,
        build: () => this.buildSession(id),
        isCurrent: () => this.repository.querySessionGeneration(id) === generation,
      });
      if (cached.session.generation === this.repository.querySessionGeneration(id)) {
        return cached;
      }
    }
  }

  // A category keeps positions in the shared list, never a duplicate of its text.
  matchingWindow(session: Session, selector: Selector, offset: number, limit: number) {
    const rows = session.affectedItems;
    if (selector.group === "all") {
      const items = rows.slice(offset, offset + limit).map(({ item, issues }) => ({ item, issues: [...issues] }));
      return { items, total: rows.length };
    }
    const code = selector.value;
    const matches = (issue: CorpusQualityIssue) => issue.code === code;
    let indexes = this.sessionCache.getView(session, code);
    if (!indexes) {
      const positions: number[] = [];
      rows.forEach(({ issues }, index) => {
        if (issues.some(matches)) positions.push(index);
      });
      this.sessionCache.setView(session, code, positions);
      indexes = positions;
    }
    const items = indexes.slice(offset, offset + limit).map(index => {
      const { item, issues } = rows[index];
      return { item, issues: issues.filter(matches) };
    });
    return { items, total: indexes.length };
  }

  async query(id: string, body: unknown = {}) {
    const query = normalizeQuery(body);
    await this.repository.requireDictionary(id);
    const { session, cacheStatus } = await this.currentSession(id);
    const base: CorpusReport = {
      dictionaryId: id,
      generation: session.generation,
      source: query.source,
      summary: session.summary,
    };
    if (query.responseMode === "summary") {
      return { ...base, diagnostics: { cache: cacheStatus } };
    }
    const { offset, limit } = query.page;
    const { items, total } = this.matchingWindow(session, query.view.selector, offset, limit);
    const result = {
      ...base,
      view: query.view,
      items,
      pageInfo: {
        total,
        limit,
        windowOffset: offset,
        hasMore: offset + items.length < total,
      },
      diagnostics: { cache: cacheStatus },
    } satisfies CorpusWindow & { view: typeof query.view; diagnostics: { cache: string } };
    return result;
  }
}

export {
  CORPUS_QUALITY_SOURCE,
  CorpusQualityService,
};
