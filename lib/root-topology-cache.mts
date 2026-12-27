import type { EntryQuerySort } from "./entry-query-model.mts";
import type { EtymologyGraph } from "./etymology-graph-model.mts";

export interface TopologyEntry {
  id: string;
  lemma: string;
  sortKey: string | null;
  position: number;
  createdAt: string | null;
  updatedAt: string | null;
}

interface RootGroupRecord {
  rootId: string;
  derivedIds: string[];
}

export interface RootTopology {
  entriesById: Map<string, TopologyEntry>;
  groups: RootGroupRecord[];
  groupsByRootId: Map<string, RootGroupRecord>;
  rootIdsByEntryId: EtymologyGraph["rootIdsByEntryId"];
  groupsBySort: Map<EntryQuerySort, RootGroupRecord[]>;
}

interface CachedTopology {
  dictionaryId: string;
  generation: number;
  createdAt: number;
  lastAccessAt: number;
  value: RootTopology;
}

export class RootTopologyCache {
  readonly maxDictionaries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CachedTopology>();
  private readonly generations = new Map<string, number>();
  private readonly metrics = {
    hits: 0, misses: 0, builds: 0, buildMs: 0, entryUpdates: 0, invalidations: 0, evictions: 0,
  };

  constructor(options: { maxDictionaries?: number; now?: () => number } = {}) {
    this.maxDictionaries = Math.max(1, Number(options.maxDictionaries) || 2);
    this.now = typeof options.now === "function" ? options.now : Date.now;
  }

  generation(dictionaryId: string) {
    return this.generations.get(dictionaryId) ?? 0;
  }

  getOrCreate({ dictionaryId, build }: { dictionaryId: string; build: () => RootTopology }) {
    if (typeof build !== "function") {
      throw new TypeError("RootTopologyCache.getOrCreate requires a build function.");
    }
    const generation = this.generation(dictionaryId);
    const cached = this.entries.get(dictionaryId);
    if (cached?.generation === generation) {
      this.metrics.hits += 1;
      cached.lastAccessAt = this.now();
      this.entries.delete(dictionaryId);
      this.entries.set(dictionaryId, cached);
      return cached.value;
    }

    if (cached) {
      this.entries.delete(dictionaryId);
    }
    this.metrics.misses += 1;
    const startedAt = this.now();
    const value = build();
    const completedAt = this.now();
    this.metrics.builds += 1;
    this.metrics.buildMs += Math.max(0, completedAt - startedAt);
    this.entries.set(dictionaryId, {
      dictionaryId,
      generation,
      createdAt: completedAt,
      lastAccessAt: completedAt,
      value,
    });
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.maxDictionaries) break;
      this.entries.delete(key);
      this.metrics.evictions += 1;
    }
    return value;
  }

  updateEntryRecords(dictionaryId: string, records: readonly (Pick<TopologyEntry, "id"> & Partial<TopologyEntry>)[] = []) {
    const cached = this.entries.get(dictionaryId);
    if (!cached || cached.generation !== this.generation(dictionaryId) || !records.length) {
      return false;
    }
    const topology = cached.value;
    for (const record of records) {
      if (!topology.entriesById.has(record.id)) {
        this.invalidateDictionary(dictionaryId);
        return false;
      }
    }
    records.forEach((record) => {
      topology.entriesById.set(record.id, {
        ...topology.entriesById.get(record.id)!,
        ...record,
      });
    });
    topology.groupsBySort.clear();
    cached.lastAccessAt = this.now();
    this.entries.delete(dictionaryId);
    this.entries.set(dictionaryId, cached);
    this.metrics.entryUpdates += records.length;
    return true;
  }

  invalidateDictionary(dictionaryId: string) {
    if (!dictionaryId) {
      return;
    }
    this.generations.set(dictionaryId, this.generation(dictionaryId) + 1);
    this.entries.delete(dictionaryId);
    this.metrics.invalidations += 1;
  }

  clear() {
    this.entries.clear();
    this.generations.clear();
  }

  stats() {
    return {
      ...this.metrics,
      dictionaryCount: this.entries.size,
    };
  }
}
