import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { loadConfig, parseEnvBool } from "@justflows/core";
import { createJfCache, type JfCache } from "@justflows/cache";
import { scopeCacheKey } from "./site-cache-key.js";
import { getJfRoot } from "../runtime/jf-root.js";
import { logCacheEventIfDebug, recordCacheEvent } from "./cache-trace.js";
import { resolvePathUnderBase } from "../security/safe-path.js";
import { cacheStoreAdapter, isCacheStoreDriver, selectCacheStore } from "./cache-stores.js";

const privateScope = new AsyncLocalStorage<boolean>();
let scopedInstance: JfCache | null = null;
export function withoutSharedCache<T>(fn: () => T): T { return privateScope.run(true, fn); }
let instance: JfCache | null = null;
let instanceEnabled: boolean | null = null;

export function cacheStorageDir(): string {
  const raw = (process.env.CACHE_DIR ?? ".cache").trim() || ".cache";
  const root = getJfRoot();
  const resolved = path.isAbsolute(raw)
    ? resolvePathUnderBase(root, path.relative(root, raw))
    : resolvePathUnderBase(root, raw);
  return resolved ?? path.join(root, ".cache");
}

/** Delete every on-disk cache file. Safe no-op if the directory is missing. */
export async function wipeCacheStorage(): Promise<void> {
  await fsp.rm(cacheStorageDir(), { recursive: true, force: true }).catch(() => undefined);
}

function wipeCacheStorageSync(): void {
  try {
    fs.rmSync(cacheStorageDir(), { recursive: true, force: true });
  } catch {
    // ignore
  }
}

/** `CACHE_MEMORY_MAX_MB` caps the memory driver; unset or out of range keeps the default. */
export function memoryLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): { maxBytes?: number } {
  const mb = Number((env.CACHE_MEMORY_MAX_MB ?? "").trim());
  if (!Number.isFinite(mb) || mb < 8 || mb > 4096) return {};
  return { maxBytes: Math.floor(mb * 1024 * 1024) };
}

function resolveCacheOptions() {
  try {
    const config = loadConfig();
    return {
      enabled: config.cache.enabled,
      driver: config.cache.driver,
      ttlSeconds: config.cache.ttlSeconds,
      dir: config.cache.dir ?? cacheStorageDir(),
    };
  } catch {
    // Pre-install or incomplete .env — read CACHE_* from process.env directly.
    const raw = process.env.CACHE_DRIVER;
    const driver: string = raw === "memory" || isCacheStoreDriver(raw) ? raw : "filesystem";
    const ttl = parseInt(process.env.CACHE_TTL_SECONDS ?? "300", 10);
    return {
      // Unset (install wizard, missing key) is off — never start writing
      // `.cache` files before the owner opts in.
      enabled: parseEnvBool(process.env.CACHE_ENABLED, false),
      driver,
      ttlSeconds: Number.isFinite(ttl) ? ttl : 300,
      dir: process.env.CACHE_DIR ?? cacheStorageDir(),
    };
  }
}

function attachObserver(cache: JfCache): JfCache {
  cache.setObserver((event) => {
    recordCacheEvent(event);
    logCacheEventIfDebug(event);
  });
  return cache;
}

/** Shared Justflows cache (jf-cache). Configure via CACHE_ENABLED, CACHE_DRIVER, etc. */
export function getJfCache(): JfCache {
  // The singleton is often created on the first request (security headers),
  // which on a fresh install is before `.env` exists. Recreate when the
  // enabled flag changes so CACHE_ENABLED=0 actually takes effect.
  /**
   * This runs many times per request. Only the enabled flag can change an
   * existing instance, and both option paths read it the same way, so the
   * full configuration is parsed only when an instance is built.
   */
  if (instance && instanceEnabled === parseEnvBool(process.env.CACHE_ENABLED, false)) return scopedInstance!;
  const opts = resolveCacheOptions();
  if (!instance || instanceEnabled !== opts.enabled) {
    /** A plugin store is attached later, when its plugin registers it; until then the cache is bypassed. */
    const pluginStore = isCacheStoreDriver(opts.driver);
    selectCacheStore(pluginStore ? opts.driver : null, opts.ttlSeconds);
    instance = attachObserver(
      createJfCache(
        pluginStore
          ? { enabled: opts.enabled, ttlSeconds: opts.ttlSeconds, adapter: cacheStoreAdapter() }
          : { ...opts, driver: opts.driver === "memory" ? "memory" : "filesystem", memoryLimits: memoryLimitsFromEnv() },
      ),
    );
    instance.setKeyScope(scopeCacheKey);
    instanceEnabled = opts.enabled;
    const base = instance;
    // A cached plugin context may retain this facade. Evaluate privacy at call time.
    scopedInstance = new Proxy(base, { get(target, property) {
      if (property === "enabled") return !privateScope.getStore() && target.enabled;
      if (property === "get") return (key: string) => privateScope.getStore() ? Promise.resolve(undefined) : target.get(key);
      if (property === "set") return (key: string, value: unknown, ttl?: number) => privateScope.getStore() ? Promise.resolve() : target.set(key, value, ttl);
      if (property === "remember") return (key: string, ttl: number, fn: () => Promise<unknown>) => privateScope.getStore() ? fn() : target.remember(key, ttl, fn);
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    } });
    if (!opts.enabled) wipeCacheStorageSync();
  }
  return scopedInstance!;
}

/** Drop the singleton so the next getJfCache() picks up fresh config. */
export function resetJfCache(): void {
  instance = null;
  scopedInstance = null;
  instanceEnabled = null;
}

/** @deprecated Use resetJfCache */
export function resetJfCacheForTests(): void {
  resetJfCache();
}
