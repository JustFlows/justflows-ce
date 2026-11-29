import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { CacheAdapter } from "./adapter.js";
import { LruStore, type LruLimits } from "./lru.js";
import { cacheKeyMatchesPrefix, isSiteShardName, siteShard } from "./site-key.js";

// This derives a cache filename from an arbitrary cache key (CodeQL's taint
// tracker flags it because some callers build that key from an object with a
// password-reset *setting*, e.g. `passwordResetEnabled`/`passwordResetRoles`
// — feature flags, never a password value). SHA-256 is the right tool here:
// fast, deterministic, collision-resistant filenames. Slow-hashing it would
// only make every cache read/write pay a multi-hundred-millisecond tax — it
// is not a credential hash.
function cacheFileName(key: string): string {
  // js/insufficient-password-hash is excluded in .github/codeql/codeql-config.yml.
  return `${createHash("sha256").update(key).digest("hex")}.json`;
}

function resolvePathUnderBase(base: string, name: string): string | null {
  const resolvedBase = path.resolve(base);
  const resolved = path.resolve(resolvedBase, name);
  return path.dirname(resolved) === resolvedBase ? resolved : null;
}

const EXPIRES_TAIL = /"expiresAt":(null|\d+)\}\s*$/;

/** The entry's expiry from the end of its file; the whole file is read only when the end does not match. */
async function readExpiresAt(file: string): Promise<number | null> {
  let handle: import("node:fs/promises").FileHandle | null = null;
  try {
    handle = await fs.open(file, "r");
    const { size } = await handle.stat();
    const length = Math.min(size, 64);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const match = EXPIRES_TAIL.exec(buffer.toString("utf8"));
    if (match) return match[1] === "null" ? null : Number(match[1]);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
  try {
    const entry = JSON.parse(await fs.readFile(file, "utf-8")) as { expiresAt?: unknown };
    return typeof entry.expiresAt === "number" ? entry.expiresAt : null;
  } catch {
    return null;
  }
}

interface Entry<T> {
  key: string;
  value: T;
  expiresAt: number | null;
}

export interface FilesystemMemoryTier extends LruLimits {
  /** How long a value read from or written to disk is answered from memory. 0 turns the tier off. */
  ttlMs: number;
}

/**
 * Hot keys (security headers, site origins, layout data) are read on every
 * request. Answering them from memory for a moment saves a file read each
 * time. Another process that writes or invalidates the same key is seen
 * within `ttlMs`; this process sees its own writes at once.
 */
export const DEFAULT_FILESYSTEM_MEMORY_TIER: FilesystemMemoryTier = {
  ttlMs: 2000,
  maxEntries: 2000,
  maxBytes: 32 * 1024 * 1024,
};

export class FilesystemCache implements CacheAdapter {
  /** The value's JSON, parsed on every read so callers get fresh objects, exactly as from disk. */
  private readonly memory: LruStore<string>;
  private readonly memoryTtlMs: number;
  /** Bumped by every delete or invalidation, so a slower disk read cannot refill the tier with a removed value. */
  private generation = 0;

  constructor(
    private readonly dir: string,
    private readonly defaultTtlSeconds = 300,
    tier: Partial<FilesystemMemoryTier> = {},
  ) {
    const { ttlMs, ...limits } = { ...DEFAULT_FILESYSTEM_MEMORY_TIER, ...tier };
    this.memoryTtlMs = ttlMs;
    this.memory = new LruStore(ttlMs > 0 ? limits : { maxEntries: 0, maxBytes: 0 });
  }

  private remember(key: string, json: string, expiresAt: number | null): void {
    if (this.memoryTtlMs <= 0) return;
    const until = Date.now() + this.memoryTtlMs;
    this.memory.set(key, json, json.length * 2, expiresAt === null ? until : Math.min(until, expiresAt));
  }

  /**
   * Filenames contain only a SHA-256 digest. The original key is stored inside
   * the entry for namespace invalidation, so uncontrolled keys never become a
   * filesystem path component.
   */
  private filePath(key: string): string {
    const shard = siteShard(key);
    const dir = shard ? path.join(this.dir, shard) : this.dir;
    const resolved = resolvePathUnderBase(dir, cacheFileName(key));
    if (!resolved) throw new Error("Invalid cache path");
    return resolved;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const held = this.memory.get(key);
    if (held !== undefined) return JSON.parse(held) as T;
    const generation = this.generation;
    try {
      const raw = await fs.readFile(this.filePath(key), "utf-8");
      const entry = JSON.parse(raw) as Entry<T>;
      if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
        await this.delete(key);
        return undefined;
      }
      const json = entry.value === undefined ? undefined : JSON.stringify(entry.value);
      if (json !== undefined && generation === this.generation) this.remember(key, json, entry.expiresAt);
      return entry.value;
    } catch {
      return undefined;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath(key)), { recursive: true });
    const ttl = ttlSeconds ?? this.defaultTtlSeconds;
    const expiresAt = ttl > 0 ? Date.now() + ttl * 1000 : null;
    const json = JSON.stringify(value);
    if (json === undefined) {
      this.memory.delete(key);
      const entry: Entry<T> = { key, value, expiresAt };
      await fs.writeFile(this.filePath(key), JSON.stringify(entry));
      return;
    }
    /** The same text `JSON.stringify(entry)` writes, without serializing the value twice. */
    await fs.writeFile(this.filePath(key), `{"key":${JSON.stringify(key)},"value":${json},"expiresAt":${JSON.stringify(expiresAt)}}`);
    this.remember(key, json, expiresAt);
  }

  async delete(key: string): Promise<void> {
    const forget = () => {
      this.generation += 1;
      this.memory.delete(key);
    };
    forget();
    await fs.unlink(this.filePath(key)).catch(() => null);
    forget();
  }

  async invalidate(prefix: string): Promise<void> {
    const forget = () => {
      this.generation += 1;
      this.memory.deleteWhere((key) => cacheKeyMatchesPrefix(key, prefix));
    };
    forget();
    try {
      await this.invalidateFiles(prefix);
    } finally {
      /** A read that started during the sweep may have seen a file the sweep then removed. */
      forget();
    }
  }

  private async invalidateFiles(prefix: string): Promise<void> {
    const shard = siteShard(prefix);
    if (shard) {
      await this.invalidateDir(path.join(this.dir, shard), prefix);
      return;
    }
    await this.invalidateDir(this.dir, prefix);
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = await fs.readdir(this.dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && isSiteShardName(entry.name)) {
        await this.invalidateDir(path.join(this.dir, entry.name), prefix);
      }
    }
  }

  private async invalidateDir(dir: string, prefix: string): Promise<void> {
    let names: string[] = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const file = resolvePathUnderBase(dir, name);
      if (!file || !name.endsWith(".json")) continue;
      const raw = await fs.readFile(file, "utf-8").catch(() => "");
      if (!raw) continue;
      let entry: Partial<Entry<unknown>>;
      try {
        entry = JSON.parse(raw) as Partial<Entry<unknown>>;
      } catch {
        continue;
      }
      if (typeof entry.key === "string" && cacheKeyMatchesPrefix(entry.key, prefix)) {
        await fs.unlink(file).catch(() => null);
      }
    }
  }

  async clear(): Promise<void> {
    const forget = () => {
      this.generation += 1;
      this.memory.clear();
    };
    forget();
    try {
      await this.clearFiles();
    } finally {
      forget();
    }
  }

  private async clearFiles(): Promise<void> {
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = await fs.readdir(this.dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        const file = resolvePathUnderBase(this.dir, entry.name);
        if (file) await fs.unlink(file).catch(() => null);
      } else if (entry.isDirectory() && isSiteShardName(entry.name)) {
        await fs.rm(path.join(this.dir, entry.name), { recursive: true, force: true }).catch(() => null);
      }
    }
  }

  /**
   * Delete expired files. An expired file is otherwise only removed when its
   * key is read again, so keys nobody asks for (old URLs, retired layouts)
   * stayed on disk for good. `expiresAt` is the last field of every entry, so
   * only the end of each file is read.
   */
  async purgeExpired(now = Date.now()): Promise<number> {
    let removed = 0;
    const sweep = async (dir: string): Promise<void> => {
      let names: string[] = [];
      try {
        names = await fs.readdir(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const file = resolvePathUnderBase(dir, name);
        if (!file) continue;
        const expiresAt = await readExpiresAt(file);
        if (expiresAt !== null && now > expiresAt) {
          await fs.unlink(file).catch(() => null);
          removed += 1;
        }
      }
    };
    await sweep(this.dir);
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = await fs.readdir(this.dir, { withFileTypes: true });
    } catch {
      return removed;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && isSiteShardName(entry.name)) await sweep(path.join(this.dir, entry.name));
    }
    return removed;
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== undefined;
  }
}
