export function estimateValueBytes(value: unknown): number {
  const seen = new WeakSet<object>();
  const pending = [value];
  let bytes = 0;

  while (pending.length) {
    const current = pending.pop();
    if (current === null || current === undefined) {
      bytes += 4;
      continue;
    }
    if (typeof current === "string") {
      bytes += current.length * 2;
      continue;
    }
    if (typeof current === "number" || typeof current === "bigint") {
      bytes += 8;
      continue;
    }
    if (typeof current === "boolean") {
      bytes += 4;
      continue;
    }
    if (typeof current !== "object" || seen.has(current)) {
      continue;
    }
    seen.add(current);
    bytes += Array.isArray(current) ? current.length * 8 : 32;
    Object.entries(current).forEach(([key, child]) => {
      bytes += key.length * 2;
      pending.push(child);
    });
  }

  return bytes;
}

export interface QueryPageCacheOptions<V> {
  maxEntries?: number;
  maxBytes?: number;
  estimateBytes?: (value: V) => number;
}

interface CacheEntry<V> {
  dictionaryId: string;
  value: V;
  bytes: number;
}

interface PendingLoad<V> {
  dictionaryId: string;
  promise: Promise<V>;
}

interface LoadKey {
  key: string;
  dictionaryId?: string;
}

// V is what the cache holds. A load whose response is not V passes a transform that makes one.
export class QueryPageCache<V> {
  maxEntries: number;
  maxBytes: number;
  estimateBytes: (value: V) => number;
  entries = new Map<string, CacheEntry<V>>();
  inFlight = new Map<string, PendingLoad<V>>();
  dictionaryGenerations = new Map<string, number>();
  totalBytes = 0;
  writeGeneration = 0;

  constructor(options: QueryPageCacheOptions<V> = {}) {
    this.maxEntries = Math.max(1, Number(options.maxEntries) || 4);
    this.maxBytes = Math.max(1, Number(options.maxBytes) || 16 * 1024 * 1024);
    this.estimateBytes = typeof options.estimateBytes === "function"
      ? options.estimateBytes
      : estimateValueBytes;
  }

  get(key: string): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, options: { dictionaryId?: string } = {}): boolean {
    const dictionaryId = String(options.dictionaryId || "");
    const bytes = Math.max(0, Number(this.estimateBytes(value)) || 0);
    const previous = this.entries.get(key);
    if (previous) {
      this.totalBytes -= previous.bytes;
      this.entries.delete(key);
    }
    if (bytes > this.maxBytes) {
      return false;
    }

    this.entries.set(key, { dictionaryId, value, bytes });
    this.totalBytes += bytes;
    this.evictOverflow();
    return this.entries.has(key);
  }

  // Options passed through a variable may have extra fields. A transform must select the second overload.
  load(options: LoadKey & { load: () => V | PromiseLike<V>; transform?: never }): Promise<V>;
  load<R>(options: LoadKey & { load: () => R | PromiseLike<R>; transform: (value: R) => V | PromiseLike<V> }): Promise<V>;
  load(options: LoadKey & { load: () => unknown; transform?: (value: unknown) => V | PromiseLike<V> }): Promise<V> {
    const key = String(options.key || "");
    const dictionaryId = String(options.dictionaryId || "");
    const load = options.load;
    // Without a transform the first overload makes the response a V.
    const transform = typeof options.transform === "function" ? options.transform : (value: unknown) => value as V;
    if (!key || typeof load !== "function") {
      return Promise.reject(new TypeError("QueryPageCache.load requires a key and load function."));
    }

    const cached = this.get(key);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending.promise;
    }

    const generation = this.dictionaryGeneration(dictionaryId);
    const writeGeneration = this.writeGeneration;
    const promise = Promise.resolve()
      .then(load)
      .then(transform)
      .then((value) => {
        if (
          this.dictionaryGeneration(dictionaryId) === generation
          && this.writeGeneration === writeGeneration
        ) {
          this.set(key, value, { dictionaryId });
        }
        return value;
      })
      .finally(() => {
        if (this.inFlight.get(key)?.promise === promise) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, { dictionaryId, promise });
    return promise;
  }

  invalidateDictionary(dictionaryId: string): void {
    const normalizedId = String(dictionaryId || "");
    if (!normalizedId) {
      return;
    }
    this.dictionaryGenerations.set(normalizedId, this.dictionaryGeneration(normalizedId) + 1);
    [...this.entries.entries()].forEach(([key, entry]) => {
      if (entry.dictionaryId === normalizedId) {
        this.totalBytes -= entry.bytes;
        this.entries.delete(key);
      }
    });
    [...this.inFlight.entries()].forEach(([key, pending]) => {
      if (pending.dictionaryId === normalizedId) {
        this.inFlight.delete(key);
      }
    });
  }

  invalidatePrefix(prefix: string, options: { dictionaryId?: string } = {}): number {
    const normalizedPrefix = String(prefix || "");
    const dictionaryId = String(options.dictionaryId || "");
    if (!normalizedPrefix) {
      return 0;
    }
    let invalidated = 0;
    [...this.entries.entries()].forEach(([key, entry]) => {
      if (key.startsWith(normalizedPrefix) && (!dictionaryId || entry.dictionaryId === dictionaryId)) {
        this.totalBytes -= entry.bytes;
        this.entries.delete(key);
        invalidated += 1;
      }
    });
    [...this.inFlight.entries()].forEach(([key, pending]) => {
      if (key.startsWith(normalizedPrefix) && (!dictionaryId || pending.dictionaryId === dictionaryId)) {
        this.inFlight.delete(key);
        invalidated += 1;
      }
    });
    if (invalidated) {
      this.writeGeneration += 1;
    }
    return invalidated;
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
    this.dictionaryGenerations.clear();
    this.totalBytes = 0;
    this.writeGeneration += 1;
  }

  dictionaryGeneration(dictionaryId: string): number {
    return this.dictionaryGenerations.get(dictionaryId) || 0;
  }

  evictOverflow(): void {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      // Both conditions mean an entry is left: maxEntries is at least 1 and totalBytes sums the entries.
      const oldestKey = this.entries.keys().next().value!;
      const oldest = this.entries.get(oldestKey);
      this.totalBytes -= oldest?.bytes || 0;
      this.entries.delete(oldestKey);
    }
  }
}
