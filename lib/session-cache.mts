// Storage and in-flight ownership shared by list and report sessions.
// The callers own descriptor identity, generation checks and payload shape.
export interface SessionCacheOptions {
  maxSessionsPerDictionary?: number;
  maxBytes?: number;
  idleTtlMs?: number;
  now?: () => number;
  estimateBytes?: (value: object) => number;
}

export interface SessionMetadata {
  sessionId: string;
  descriptorKey: string;
  dictionaryId: string;
  createdAt: number;
  lastAccessAt: number;
  estimatedBytes: number;
}

export type CacheStatus = "miss" | "hit" | "in_flight";

export function estimateValueBytes(value: unknown): number {
  const seen = new WeakSet<object>();
  const pending = [value];
  let bytes = 0;
  while (pending.length) {
    const current = pending.pop();
    if (current === null || current === undefined) {
      bytes += 4;
    } else if (typeof current === "string") {
      bytes += current.length * 2;
    } else if (typeof current === "number" || typeof current === "bigint") {
      bytes += 8;
    } else if (typeof current === "boolean") {
      bytes += 4;
    } else if (typeof current === "object" && !seen.has(current)) {
      seen.add(current);
      if (current instanceof Map) {
        bytes += 32 + current.size * 16;
        current.forEach((child, key) => {
          pending.push(key, child);
        });
      } else if (current instanceof Set) {
        bytes += 32 + current.size * 8;
        current.forEach((child) => pending.push(child));
      } else {
        bytes += Array.isArray(current) ? current.length * 8 : 32;
        Object.entries(current).forEach(([key, child]) => {
          bytes += key.length * 2;
          pending.push(child);
        });
      }
    }
  }
  return bytes;
}

export abstract class SessionCache<S extends SessionMetadata> {
  readonly maxSessionsPerDictionary: number;
  readonly maxBytes: number;
  readonly idleTtlMs: number;
  readonly sessions = new Map<string, S>();
  protected readonly inFlight = new Map<string, { dictionaryId: string; promise: Promise<S> }>();
  protected totalBytes = 0;
  protected readonly metrics = {
    hits: 0, misses: 0, inFlightHits: 0, builds: 0, buildMs: 0, evictions: 0, oversized: 0,
  };
  private readonly now: () => number;
  private readonly estimateBytes: (value: object) => number;
  private nextSessionId = 1;

  protected constructor(options: SessionCacheOptions, sessionsPerDictionary: number, bytes: number) {
    this.maxSessionsPerDictionary = Math.max(1, Number(options.maxSessionsPerDictionary) || sessionsPerDictionary);
    this.maxBytes = Math.max(1, Number(options.maxBytes) || bytes);
    this.idleTtlMs = Math.max(1, Number(options.idleTtlMs) || 2 * 60 * 1000);
    this.now = typeof options.now === "function" ? options.now : Date.now;
    this.estimateBytes = typeof options.estimateBytes === "function" ? options.estimateBytes : estimateValueBytes;
  }

  protected measure<T extends object>(session: T) {
    return Object.assign(session, { estimatedBytes: Math.max(0, Number(this.estimateBytes(session)) || 0) });
  }

  protected async load<T>(
    descriptorKey: string, dictionaryId: string,
    build: () => T | Promise<T>,
    complete: (value: T, id: number, at: number) => S,
    isCurrent: () => boolean,
  ): Promise<{ session: S; cacheStatus: CacheStatus }> {
    const cached = this.get(descriptorKey);
    if (cached) {
      this.metrics.hits++;
      return { session: cached, cacheStatus: "hit" };
    }
    const pending = this.inFlight.get(descriptorKey);
    if (pending) {
      this.metrics.hits++;
      this.metrics.inFlightHits++;
      return { session: await pending.promise, cacheStatus: "in_flight" };
    }
    this.metrics.misses++;
    const startedAt = this.now();
    const promise: Promise<S> = Promise.resolve().then(build).then(value => {
      const completedAt = this.now();
      this.metrics.builds++;
      this.metrics.buildMs += Math.max(0, completedAt - startedAt);
      const session = complete(value, this.nextSessionId++, completedAt);
      // A reset can reuse the same generation. Only the registered
      // builder still owns this key, even when the generation matches.
      if (this.inFlight.get(descriptorKey)?.promise === promise && isCurrent()) {
        this.set(descriptorKey, session);
      }
      return session;
    }).finally(() => {
      if (this.inFlight.get(descriptorKey)?.promise === promise) this.inFlight.delete(descriptorKey);
    });
    this.inFlight.set(descriptorKey, { dictionaryId, promise });
    return { session: await promise, cacheStatus: "miss" };
  }

  get(key: string) {
    this.evictExpired();
    const session = this.sessions.get(key);
    if (!session) return null;
    session.lastAccessAt = this.now();
    this.sessions.delete(key);
    this.sessions.set(key, session);
    return session;
  }

  set(key: string, session: S) {
    this.remove(key, "replacement");
    if (session.estimatedBytes > this.maxBytes) {
      this.metrics.oversized++;
      return false;
    }
    this.sessions.set(key, session);
    this.totalBytes += session.estimatedBytes;
    this.evictOverflow(session.dictionaryId);
    return this.sessions.has(key);
  }

  private evictExpired() {
    const cutoff = this.now() - this.idleTtlMs;
    for (const [key, session] of this.sessions) {
      if (session.lastAccessAt < cutoff) this.remove(key);
    }
  }

  protected evictOverflow(dictionaryId: string) {
    const keys: string[] = [];
    for (const [key, session] of this.sessions) {
      if (session.dictionaryId === dictionaryId) keys.push(key);
    }
    for (let i = 0; i < keys.length - this.maxSessionsPerDictionary; i++) this.remove(keys[i]);
    for (const key of this.sessions.keys()) {
      if (this.totalBytes <= this.maxBytes) break;
      this.remove(key);
    }
  }

  remove(key: string, reason: "eviction" | "invalidation" | "replacement" = "eviction") {
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    this.totalBytes -= session.estimatedBytes;
    if (reason === "eviction") this.metrics.evictions++;
  }

  clear() {
    this.sessions.clear();
    this.inFlight.clear();
    this.totalBytes = 0;
  }

  stats() {
    this.evictExpired();
    return {
      ...this.metrics, sessionCount: this.sessions.size,
      inFlightCount: this.inFlight.size, estimatedBytes: this.totalBytes,
    };
  }
}
