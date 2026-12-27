import { SessionCache, estimateValueBytes, type SessionCacheOptions, type SessionMetadata } from "./session-cache.mts";

const VIEW_CACHE_LIMIT = 12;
const EMPTY_MAP_BYTES = estimateValueBytes(new Map());

export interface FeatureDescriptor {
  dictionaryId: string;
  generation: number;
}

interface ViewEntry<V> {
  value: V;
  bytes: number;
}

export type FeatureSession<P extends object, V, D extends FeatureDescriptor = FeatureDescriptor> =
  SessionMetadata & P & { descriptor: D; generation: number; viewCache: Map<string, ViewEntry<V>> };

export class FeatureResultSessionCache<P extends object, V = unknown, D extends FeatureDescriptor = FeatureDescriptor>
  extends SessionCache<FeatureSession<P, V, D>> {
  constructor(options: SessionCacheOptions = {}) {
    super(options, 4, 32 * 1024 * 1024);
  }

  descriptorKey(descriptor: D) {
    return JSON.stringify(descriptor);
  }

  async getOrCreate({ descriptor, build, isCurrent = () => true }: {
    descriptor: D;
    build: (descriptor: D) => P | Promise<P>;
    isCurrent?: () => boolean;
  }) {
    if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)) {
      throw new TypeError("FeatureResultSessionCache requires a descriptor.");
    }
    if (typeof build !== "function") {
      throw new TypeError("FeatureResultSessionCache requires a build function.");
    }
    const descriptorKey = this.descriptorKey(descriptor);
    const { dictionaryId, generation } = descriptor;
    return this.load(descriptorKey, dictionaryId, () => build(descriptor),
      (value, id, at) => this.measure({
        sessionId: `feature-session-${id}`, descriptor, descriptorKey, dictionaryId, generation,
        createdAt: at, lastAccessAt: at, ...value,
        viewCache: new Map<string, ViewEntry<V>>(), estimatedBytes: 0,
      }),
      isCurrent,
    );
  }

  getView(session: FeatureSession<P, V, D>, key: string): V | null {
    if (this.sessions.get(session.descriptorKey) !== session) return null;
    const views = session.viewCache;
    const entry = views.get(key);
    if (!entry) return null;
    views.delete(key);
    views.set(key, entry);
    return entry.value;
  }

  setView(session: FeatureSession<P, V, D>, key: string, value: V) {
    if (this.sessions.get(session.descriptorKey) !== session) return;
    const views = session.viewCache;
    const drop = (oldKey: string, { bytes }: ViewEntry<V>) => {
      views.delete(oldKey);
      session.estimatedBytes -= bytes;
      this.totalBytes -= bytes;
    };
    const previous = views.get(key);
    if (previous) drop(key, previous);

    // Price just the new map entry, including its key. A hit or an eviction
    // never has to traverse the ordered IDs or the underlying rule results.
    const entry = { value, bytes: 0 };
    entry.bytes = estimateValueBytes(new Map([[key, entry]])) - EMPTY_MAP_BYTES;
    let baseBytes = session.estimatedBytes;
    for (const cached of views.values()) baseBytes -= cached.bytes;
    if (baseBytes + entry.bytes > this.maxBytes) {
      this.metrics.oversized++;
      return;
    }
    // Discard older orderings before giving up a reusable base session.
    for (const [oldKey, old] of views) {
      if (views.size < VIEW_CACHE_LIMIT && session.estimatedBytes + entry.bytes <= this.maxBytes) break;
      drop(oldKey, old);
    }
    views.set(key, entry);
    session.estimatedBytes += entry.bytes;
    this.totalBytes += entry.bytes;
    this.evictOverflow(session.dictionaryId);
  }
}
