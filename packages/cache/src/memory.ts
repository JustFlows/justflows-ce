import type { CacheAdapter } from "./adapter.js";
import { estimateBytes, LruStore, type LruLimits } from "./lru.js";
import { cacheKeyMatchesPrefix } from "./site-key.js";

/**
 * Defaults for the in-process cache. Page HTML is the largest thing it holds,
 * so the byte budget, not the entry count, is what usually limits it.
 */
export const DEFAULT_MEMORY_CACHE_LIMITS: LruLimits = {
  maxEntries: 10_000,
  maxBytes: 128 * 1024 * 1024,
};

export class MemoryCache implements CacheAdapter {
  private readonly store: LruStore<unknown>;
  private readonly defaultTtl: number;

  constructor(defaultTtlSeconds = 300, limits: Partial<LruLimits> = {}) {
    this.defaultTtl = defaultTtlSeconds;
    this.store = new LruStore({ ...DEFAULT_MEMORY_CACHE_LIMITS, ...limits });
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined;
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const ttl = ttlSeconds ?? this.defaultTtl;
    this.store.set(key, value, estimateBytes(value), ttl > 0 ? Date.now() + ttl * 1000 : null);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async invalidate(prefix: string): Promise<void> {
    this.store.deleteWhere((key) => cacheKeyMatchesPrefix(key, prefix));
  }

  async clear(): Promise<void> {
    this.store.clear();
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== undefined;
  }

  /** Remove expired entries. Writes also sweep now and then. */
  async purgeExpired(): Promise<number> {
    return this.store.purgeExpired();
  }

  /** Entries and estimated bytes held, for diagnostics. */
  usage(): { entries: number; bytes: number } {
    return { entries: this.store.size, bytes: this.store.totalBytes };
  }
}
