import { entryQueryIdentity, type EntryQuery } from "./entry-query-model.mts";
import type { SearchSummary } from "./api-contract.mts";
import { SessionCache, type SessionCacheOptions, type SessionMetadata } from "./session-cache.mts";

type QueryKind = "entries" | "rootGroups";
type Fields = readonly string[] | ReadonlySet<string>;
export type SessionQuery = Partial<EntryQuery> & { q?: string; searchFields?: Fields; fields?: Fields; fuzzyFields?: Fields };

interface DescriptorInput {
  kind: QueryKind;
  dictionaryId: string;
  query?: SessionQuery;
  cacheGeneration?: number;
}

function sortedUniqueStrings(values?: Fields) {
  const source = values instanceof Set ? [...values] : Array.isArray(values) ? values : [];
  return [...new Set(source.map(value => String(value || "")).filter(Boolean))].sort();
}

export function createQueryDescriptor({ kind, dictionaryId, cacheGeneration = 0, query = {} }: DescriptorInput) {
  const base = { dictionaryId, cacheGeneration };
  if (kind === "entries") return { kind, ...base, ...entryQueryIdentity(query) };
  const q = String(query.q || "");
  return {
    kind, ...base, q, sort: query.sort || "lemmaAsc",
    fields: q ? sortedUniqueStrings(query.searchFields || query.fields) : [],
    fuzzyFields: q ? sortedUniqueStrings(query.fuzzyFields) : [],
  };
}

type Descriptor = ReturnType<typeof createQueryDescriptor>;

export function queryDescriptorKey(descriptor: Descriptor) {
  return JSON.stringify(descriptor);
}

interface Results {
  entries: { orderedIds: string[]; entryIndexById: Map<string, number> };
  rootGroups: {
    groups: { rootId: string; derivedIds: string[]; matchedDerivedIds: string[]; rootMatches: boolean }[];
    groupIndexByRootId: Map<string, number>;
  };
}

type QueryData<K extends QueryKind> = Results[K] & { searchSummary: SearchSummary | null };

export interface QuerySessionRequest<K extends QueryKind = QueryKind> {
  kind: K;
  dictionaryId: string;
  dictionaryUpdatedAt?: string;
  query?: SessionQuery;
  build: (descriptor: Descriptor) => QueryData<K> | Promise<QueryData<K>>;
}

export type QuerySession<K extends QueryKind = QueryKind> = SessionMetadata & QueryData<K> & {
  kind: K;
  descriptor: Descriptor;
  dictionaryUpdatedAt: string;
  cacheGeneration: number;
};

export class QuerySessionCache extends SessionCache<QuerySession> {
  private readonly generations = new Map<string, number>();
  private invalidations = 0;

  constructor(options: SessionCacheOptions = {}) {
    super(options, 8, 64 * 1024 * 1024);
  }

  generation(dictionaryId: string) {
    return this.generations.get(dictionaryId) ?? 0;
  }

  getOrCreate<K extends QueryKind>(request: QuerySessionRequest<K>): Promise<QuerySession<K>>;
  async getOrCreate({ kind, dictionaryId, dictionaryUpdatedAt = "", query, build }: QuerySessionRequest) {
    if (typeof build !== "function") {
      throw new TypeError("QuerySessionCache.getOrCreate requires a build function.");
    }
    const cacheGeneration = this.generation(dictionaryId);
    const descriptor = createQueryDescriptor({ kind, dictionaryId, cacheGeneration, query });
    const descriptorKey = queryDescriptorKey(descriptor);
    const { session } = await this.load(descriptorKey, dictionaryId, () => build(descriptor),
      (value, id, at) => this.measure({
        sessionId: `query-session-${id}`,
        descriptor, descriptorKey, kind, dictionaryId,
        // Color changes advance this timestamp without changing query results.
        dictionaryUpdatedAt, cacheGeneration, createdAt: at, lastAccessAt: at, ...value,
      }),
      () => this.generation(dictionaryId) === cacheGeneration,
    );
    return session;
  }

  invalidateDictionary(dictionaryId: string) {
    if (!dictionaryId) return;
    this.generations.set(dictionaryId, this.generation(dictionaryId) + 1);
    this.invalidations++;
    for (const [key, session] of this.sessions) {
      if (session.dictionaryId === dictionaryId) this.remove(key, "invalidation");
    }
    for (const [key, pending] of this.inFlight) {
      if (pending.dictionaryId === dictionaryId) this.inFlight.delete(key);
    }
  }

  override clear() {
    super.clear();
    this.generations.clear();
  }

  override stats() {
    const stats = super.stats();
    const sessionsByKind: Partial<Record<QueryKind, number>> = {};
    for (const { kind } of this.sessions.values()) sessionsByKind[kind] = (sessionsByKind[kind] ?? 0) + 1;
    return { ...stats, invalidations: this.invalidations, sessionsByKind };
  }
}
