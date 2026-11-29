// SPDX-License-Identifier: MIT

interface LruEntry<V> {
  value: V;
  bytes: number;
  expiresAt: number | null;
}

export interface LruLimits {
  /** Most entries held at once. */
  maxEntries: number;
  /** Most estimated bytes held at once. A single larger value is not kept. */
  maxBytes: number;
}

/**
 * A bounded map that drops the least recently used entries once it holds more
 * than `maxEntries` entries or `maxBytes` estimated bytes. Expired entries are
 * dropped when read and swept now and then while writing, so keys that are
 * never read again cannot pile up.
 */
export class LruStore<V> {
  private readonly entries = new Map<string, LruEntry<V>>();
  private bytes = 0;
  private writesSinceSweep = 0;

  constructor(private readonly limits: LruLimits) {}

  get size(): number {
    return this.entries.size;
  }

  get totalBytes(): number {
    return this.bytes;
  }

  get(key: string, now = Date.now()): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && now > entry.expiresAt) {
      this.remove(key, entry);
      return undefined;
    }
    /** Map keeps insertion order, so re-inserting marks the entry as recently used. */
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, bytes: number, expiresAt: number | null): void {
    const existing = this.entries.get(key);
    if (existing) this.remove(key, existing);
    if (bytes > this.limits.maxBytes || this.limits.maxEntries < 1) return;
    this.entries.set(key, { value, bytes, expiresAt });
    this.bytes += bytes;
    if (++this.writesSinceSweep >= 1000) {
      this.writesSinceSweep = 0;
      this.purgeExpired();
    }
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.limits.maxEntries && this.bytes <= this.limits.maxBytes) break;
      this.remove(oldest, entry);
    }
  }

  delete(key: string): void {
    const entry = this.entries.get(key);
    if (entry) this.remove(key, entry);
  }

  deleteWhere(match: (key: string) => boolean): void {
    for (const [key, entry] of this.entries) {
      if (match(key)) this.remove(key, entry);
    }
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }

  purgeExpired(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt !== null && now > entry.expiresAt) {
        this.remove(key, entry);
        removed += 1;
      }
    }
    return removed;
  }

  private remove(key: string, entry: LruEntry<V>): void {
    this.entries.delete(key);
    this.bytes -= entry.bytes;
  }
}

/**
 * Rough heap size of a cached value: two bytes per character of its JSON (or
 * of the string itself). Values that cannot be serialized count as 1 KiB.
 */
export function estimateBytes(value: unknown): number {
  if (typeof value === "string") return value.length * 2;
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 16 : json.length * 2;
  } catch {
    return 1024;
  }
}
