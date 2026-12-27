// SPDX-License-Identifier: MIT

import { createHash } from "node:crypto";

import { isMissingTableError } from "../database/schema-errors.js";
import {
  createDbClient,
  getControlDb,
  runWithDatabase,
  type DbClient,
  type DbConnectionConfig,
} from "../database/db.js";
import { decryptSecret } from "../security/secret-box.js";
import { effectiveDatabaseMode } from "./choice.js";
import { singleSiteScope } from "./registry.js";
import type { DatabaseChoice, DatabaseMode } from "./context.js";

export interface SeparateDatabaseRow {
  id: string;
  tenant_id: string;
  site_id: string | null;
  mode: string;
  status: string;
  driver: string | null;
  host: string | null;
  port: number | null;
  database_name: string | null;
  username: string | null;
  password_ciphertext: string | null;
  updated_at: string;
}

interface PoolEntry {
  client: Promise<DbClient>;
  /** Last call through this pool, so a long job that keeps using it is never closed under it. */
  lastUsed: number;
  /** Set once no row uses this pool any more; closed as soon as it falls idle. */
  replaced: boolean;
}

/**
 * Open pools by connection target, so every row that names the same database
 * with the same credentials shares one pool. One pool per row let a platform
 * whose sites all live in one customer database hold five connections per
 * visited site, until PostgreSQL ran out of slots and a core update could not
 * migrate.
 */
const pools = new Map<string, PoolEntry>();

/**
 * Which pool each row version (`<row id>:<updated_at>`) uses, so the password
 * is decrypted once per version and not on every request.
 */
const rowPools = new Map<string, string>();

/** A replaced pool closes after this long without a call; in-flight requests finish first. */
const REPLACED_IDLE_MS = 60_000;
/** Any pool unused this long is closed; the next request opens a new one. */
const IDLE_MS = 30 * 60_000;
const SWEEP_EVERY_MS = 30_000;
let sweeper: NodeJS.Timeout | null = null;

function closeEntry(entry: PoolEntry): void {
  void entry.client.then((client) => client.close()).catch(() => undefined);
}

/** Forget a closed pool and every row version that pointed at it. */
function forgetPool(poolKey: string): void {
  pools.delete(poolKey);
  for (const [rowKey, target] of [...rowPools.entries()]) {
    if (target === poolKey) rowPools.delete(rowKey);
  }
}

function poolInUse(poolKey: string): boolean {
  for (const target of rowPools.values()) if (target === poolKey) return true;
  return false;
}

/** Close pools that were replaced or have sat unused. Exported for tests. */
export function sweepSeparateDatabasePools(now = Date.now()): void {
  for (const [key, entry] of [...pools.entries()]) {
    const idle = now - entry.lastUsed;
    if ((entry.replaced && idle >= REPLACED_IDLE_MS) || idle >= IDLE_MS) {
      forgetPool(key);
      closeEntry(entry);
    }
  }
  if (pools.size === 0 && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
}

function startSweeper(): void {
  if (sweeper) return;
  sweeper = setInterval(() => sweepSeparateDatabasePools(), SWEEP_EVERY_MS);
  sweeper.unref();
}

/** The pool's client, recording each call as a use. */
function tracked(client: DbClient, entry: PoolEntry): DbClient {
  const touch = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
    entry.lastUsed = Date.now();
    return fn(...args);
  };
  return {
    ...client,
    run: touch(client.run),
    query: touch(client.query) as DbClient["query"],
    execute: touch(client.execute),
    transaction: touch(client.transaction) as DbClient["transaction"],
    ...(client.reserve ? { reserve: touch(client.reserve) } : {}),
  };
}

function usableDriver(row: SeparateDatabaseRow): DbConnectionConfig["driver"] | null {
  if (row.mode !== "separate" || row.status !== "ready") return null;
  if (!row.host || !row.database_name || !row.username || !row.driver) return null;
  return row.driver === "postgres" || row.driver === "mysql" || row.driver === "mariadb" ? row.driver : null;
}

export function databaseConfigFromRow(row: SeparateDatabaseRow): DbConnectionConfig | null {
  const driver = usableDriver(row);
  if (!driver || !row.host || !row.database_name || !row.username) return null;
  return {
    driver,
    host: row.host,
    port: String(row.port ?? (driver === "postgres" ? 5432 : 3306)),
    database: row.database_name,
    username: row.username,
    password: decryptSecret(row.password_ciphertext ?? ""),
  };
}

/**
 * The pool key for a connection target. The password is hashed so a changed
 * password opens a new pool without the plaintext sitting in a map key.
 */
function poolKeyFor(config: DbConnectionConfig): string {
  const password = createHash("sha256").update(config.password).digest("hex");
  return JSON.stringify([config.driver, config.host.toLowerCase(), config.port, config.database, config.username, password]);
}

/**
 * Drop a row's cached connection so the next use opens one with the saved
 * credentials. A pool that other rows still use stays open for them.
 */
export async function dropSeparateDatabasePool(databaseId: string): Promise<void> {
  const prefix = `${databaseId}:`;
  const targets = new Set<string>();
  for (const [rowKey, target] of [...rowPools.entries()]) {
    if (!rowKey.startsWith(prefix)) continue;
    rowPools.delete(rowKey);
    targets.add(target);
  }
  for (const target of targets) {
    if (poolInUse(target)) continue;
    const entry = pools.get(target);
    if (!entry) continue;
    pools.delete(target);
    await entry.client.then((client) => client.close()).catch(() => undefined);
  }
}

/**
 * Runs on every request to such a site; the password is decrypted only when a
 * row version is first seen. Concurrent first requests share one pool, and so
 * do rows that name the same database with the same credentials. A row whose
 * `updated_at` moved is looked up again; a pool no row uses any more is closed
 * once idle.
 */
export async function borrowSeparateDatabase(row: SeparateDatabaseRow): Promise<DbClient | null> {
  if (!usableDriver(row)) return null;
  const rowKey = `${row.id}:${row.updated_at}`;
  const known = rowPools.get(rowKey);
  const cached = known ? pools.get(known) : undefined;
  if (cached) {
    cached.lastUsed = Date.now();
    return cached.client;
  }
  const config = databaseConfigFromRow(row);
  if (!config) return null;
  const poolKey = poolKeyFor(config);

  const prefix = `${row.id}:`;
  const previous = new Set<string>();
  for (const [other, target] of [...rowPools.entries()]) {
    if (other !== rowKey && other.startsWith(prefix)) {
      rowPools.delete(other);
      previous.add(target);
    }
  }
  rowPools.set(rowKey, poolKey);
  for (const target of previous) {
    const older = pools.get(target);
    if (older && target !== poolKey && !poolInUse(target)) older.replaced = true;
  }

  let entry = pools.get(poolKey);
  if (entry) {
    entry.replaced = false;
    entry.lastUsed = Date.now();
  } else {
    const opened = { lastUsed: Date.now(), replaced: false } as PoolEntry;
    opened.client = createDbClient(config).then((client) => tracked(client, opened));
    pools.set(poolKey, opened);
    opened.client.catch(() => {
      if (pools.get(poolKey) === opened) forgetPool(poolKey);
    });
    entry = opened;
  }
  startSweeper();
  return entry.client;
}

export async function separateDatabaseForSite(tenantId: string, siteId: string, choice: DatabaseChoice, tenantMode: DatabaseMode): Promise<SeparateDatabaseRow | null> {
  if (effectiveDatabaseMode(tenantMode, choice) !== "separate") return null;
  const db = await getControlDb();
  const rows = await db.query<SeparateDatabaseRow>(
    `SELECT id, tenant_id, site_id, mode, status, driver, host, port, database_name, username,
            password_ciphertext, updated_at
     FROM tenant_databases
     WHERE tenant_id = ? AND status = 'ready' AND mode = 'separate'
       AND (site_id = ? OR site_id IS NULL)
     ORDER BY CASE WHEN site_id IS NULL THEN 1 ELSE 0 END`,
    [tenantId, siteId],
  );
  if (choice === "separate") return rows.find((row) => row.site_id === siteId) ?? null;
  return rows.find((row) => row.site_id === null) ?? rows[0] ?? null;
}

async function readySeparateDatabases(): Promise<SeparateDatabaseRow[]> {
  try {
    const db = await getControlDb();
    return await db.query<SeparateDatabaseRow>(
      `SELECT id, tenant_id, site_id, mode, status, driver, host, port, database_name, username,
              password_ciphertext, updated_at
       FROM tenant_databases
       WHERE mode = 'separate' AND status = 'ready'`,
    );
  } catch {
    return [];
  }
}

/** Run on every ready separate database. The same database is opened once. */
export async function runOnSeparateDatabases<T>(fn: () => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  const seen = new Set<string>();
  for (const row of await readySeparateDatabases()) {
    const key = `${row.host}:${row.port}:${row.database_name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const client = await borrowSeparateDatabase(row);
      if (!client) continue;
      results.push(await runWithDatabase(client, fn));
    } catch (err) {
      console.error(
        "[justflows] tenant database job failed:",
        JSON.stringify(err instanceof Error ? err.message.replace(/[\r\n]/g, " ") : "failed"),
      );
    }
  }
  return results;
}

/**
 * Like runAcrossDatabases, but any database that cannot be reached or
 * queried makes the whole call throw. For checks whose answer must cover
 * every site, such as "is anything still using this file?".
 */
export async function runAcrossDatabasesStrict<T>(fn: () => Promise<T>): Promise<T[]> {
  const results: T[] = [await fn()];
  const seen = new Set<string>();
  const db = await getControlDb();
  const rows = await db.query<SeparateDatabaseRow>(
    `SELECT id, tenant_id, site_id, mode, status, driver, host, port, database_name, username,
            password_ciphertext, updated_at
     FROM tenant_databases
     WHERE mode = 'separate' AND status = 'ready'`,
  ).catch((error: unknown) => {
    // An install without the tenancy tables has no other databases.
    if (isMissingTableError(error)) return [] as SeparateDatabaseRow[];
    throw error;
  });
  for (const row of rows) {
    const key = `${row.host}:${row.port}:${row.database_name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const client = await borrowSeparateDatabase(row);
    if (!client) throw new Error("A site database could not be opened");
    results.push(await runWithDatabase(client, fn));
  }
  return results;
}

/** Run once on the installation database and once on every ready separate database. */
export async function runAcrossDatabases<T>(fn: () => Promise<T>): Promise<T[]> {
  return [await fn(), ...(await runOnSeparateDatabases(fn))];
}

/**
 * Run `fn` on every active site, in its database. `options.siteId` limits it
 * to that one site, `options.tenantId` to the sites of that workspace.
 */
export async function eachActiveSite(fn: (siteId: string) => Promise<void>, options: { siteId?: string; tenantId?: string } = {}): Promise<void> {
  let sites: Array<{ id: string; tenant_id: string; database_choice: string; database_mode: string }> = [];
  let registry = false;
  try {
    const db = await getControlDb();
    const filters: string[] = [];
    const params: string[] = [];
    if (options.siteId) {
      filters.push(" AND s.id = ?");
      params.push(options.siteId);
    }
    if (options.tenantId) {
      filters.push(" AND s.tenant_id = ?");
      params.push(options.tenantId);
    }
    sites = await db.query(
      `SELECT s.id, s.tenant_id, s.database_choice, t.database_mode
       FROM sites s JOIN tenants t ON t.id = s.tenant_id
       WHERE s.status = 'active' AND t.status = 'active'${filters.join("")}`,
      params,
    );
    registry = true;
    const only = await singleSiteScope(db);
    if (only) sites = sites.filter((site) => site.id === only);
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
    sites = [];
  }
  if (sites.length === 0) {
    // No site registry (single-site install): the one site, when it is the one asked for.
    if (registry) {
      const total = await (await getControlDb()).query("SELECT id FROM sites LIMIT 1");
      if (total.length > 0) return;
    }
    const { getSiteId } = await import("../settings/site-settings.js");
    const siteId = await getSiteId();
    if (siteId && (!options.siteId || options.siteId === siteId) && !options.tenantId) await fn(siteId);
    return;
  }
  for (const site of sites) {
    try {
      const choice = site.database_choice === "current" || site.database_choice === "separate" ? site.database_choice : "inherit";
      const mode = site.database_mode === "separate" ? "separate" : "current";
      const row = await separateDatabaseForSite(site.tenant_id, site.id, choice, mode);
      if (!row) {
        await fn(site.id);
        continue;
      }
      const client = await borrowSeparateDatabase(row);
      if (!client) continue;
      await runWithDatabase(client, () => fn(site.id));
    } catch (err) {
      console.error(
        "[justflows] site job failed:",
        JSON.stringify(err instanceof Error ? err.message.replace(/[\r\n]/g, " ") : "failed"),
      );
    }
  }
}

/** Bounded activity checks against the authoritative registry, even in a content DB. */
export async function activeSiteIds(siteIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(siteIds)];
  const active = new Set<string>();
  if (ids.length === 0) return active;
  const db = await getControlDb();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    try {
      const rows = await db.query<{ id: string }>(
        `SELECT s.id FROM sites s JOIN tenants t ON t.id = s.tenant_id WHERE s.status = 'active' AND t.status = 'active' AND s.id IN (${batch.map(() => "?").join(", ")})`, batch,
      );
      for (const row of rows) active.add(String(row.id));
    } catch (error) {
      if (!isMissingTableError(error)) throw error;
      // Pre-tenancy installations only have their local site.
      for (const id of batch) active.add(id);
    }
  }
  const only = await singleSiteScope(db).catch(() => null);
  if (only) for (const id of [...active]) if (id !== only) active.delete(id);
  return active;
}
