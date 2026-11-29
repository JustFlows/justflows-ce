// SPDX-License-Identifier: MIT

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
  /** Set once a newer pool for the same database opened; closed as soon as it falls idle. */
  replaced: boolean;
}

const pools = new Map<string, PoolEntry>();

/** A replaced pool closes after this long without a call; in-flight requests finish first. */
const REPLACED_IDLE_MS = 60_000;
/** Any pool unused this long is closed; the next request opens a new one. */
const IDLE_MS = 30 * 60_000;
const SWEEP_EVERY_MS = 30_000;
let sweeper: NodeJS.Timeout | null = null;

function closeEntry(entry: PoolEntry): void {
  void entry.client.then((client) => client.close()).catch(() => undefined);
}

/** Close pools that were replaced or have sat unused. Exported for tests. */
export function sweepSeparateDatabasePools(now = Date.now()): void {
  for (const [key, entry] of [...pools.entries()]) {
    const idle = now - entry.lastUsed;
    if ((entry.replaced && idle >= REPLACED_IDLE_MS) || idle >= IDLE_MS) {
      pools.delete(key);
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

/** Drop a cached connection so the next use opens one with the saved credentials. */
export async function dropSeparateDatabasePool(databaseId: string): Promise<void> {
  const prefix = `${databaseId}:`;
  for (const [key, entry] of [...pools.entries()]) {
    if (!key.startsWith(prefix)) continue;
    pools.delete(key);
    await entry.client.then((client) => client.close()).catch(() => undefined);
  }
}

/**
 * Runs on every request to such a site; the password is decrypted only when a
 * pool is opened. Concurrent first requests share one pool. A row whose
 * `updated_at` moved gets a new pool, and the old one is closed once idle.
 */
export async function borrowSeparateDatabase(row: SeparateDatabaseRow): Promise<DbClient | null> {
  if (!usableDriver(row)) return null;
  const key = `${row.id}:${row.updated_at}`;
  const cached = pools.get(key);
  if (cached) {
    cached.lastUsed = Date.now();
    return cached.client;
  }
  const config = databaseConfigFromRow(row);
  if (!config) return null;
  const entry = { lastUsed: Date.now(), replaced: false } as PoolEntry;
  entry.client = createDbClient(config).then((client) => tracked(client, entry));
  pools.set(key, entry);
  entry.client.catch(() => {
    if (pools.get(key) === entry) pools.delete(key);
  });
  const prefix = `${row.id}:`;
  for (const [other, older] of pools) {
    if (other !== key && other.startsWith(prefix)) older.replaced = true;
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

/** Run `fn` on every active site, in its database; `options.siteId` limits it to that one site. */
export async function eachActiveSite(fn: (siteId: string) => Promise<void>, options: { siteId?: string } = {}): Promise<void> {
  let sites: Array<{ id: string; tenant_id: string; database_choice: string; database_mode: string }> = [];
  let registry = false;
  try {
    const db = await getControlDb();
    const only = options.siteId ? " AND s.id = ?" : "";
    sites = await db.query(
      `SELECT s.id, s.tenant_id, s.database_choice, t.database_mode
       FROM sites s JOIN tenants t ON t.id = s.tenant_id
       WHERE s.status = 'active' AND t.status = 'active'${only}`,
      options.siteId ? [options.siteId] : [],
    );
    registry = true;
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
    if (siteId && (!options.siteId || options.siteId === siteId)) await fn(siteId);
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
  return active;
}
