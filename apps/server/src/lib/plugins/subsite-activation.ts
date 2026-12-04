// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { PLUGIN_ID_RE } from "@justflows/sdk";
import { getControlDb, getDb } from "../database/db.js";
import { sqlTimestamp } from "../database/sql-time.js";
import { getJfRoot } from "../runtime/jf-root.js";
import { openNoFollowSync } from "../security/open-no-follow.js";
import { eachActiveSite } from "../tenancy/connections.js";
import { installationRootSiteId } from "../tenancy/registry.js";
import { flagMustStayOn, PLUGIN_ENABLED_SUFFIX } from "./subsite-activation-flags.js";
import { lockSubsiteActivations, unlockSubsiteActivations } from "./subsite-activation-lock.js";

/**
 * What a site other than the installation root had turned on before a core
 * update or a plugin update. The update puts this back if the swap turned it off.
 */
export interface SubsiteActivationKeep {
  active: Array<{ siteId: string; pluginId: string }>;
  /**
   * `limit` null means the flag was not stored (still on). A stored 0 is kept
   * in the list so a later restore does not turn it on.
   */
  flags: Array<{ siteId: string; key: string; limit: number | null }>;
}

const SITE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_KEEP_BYTES = 2 * 1024 * 1024;

function keepPath(): string {
  return path.join(getJfRoot(), ".updates", "subsite-plugin-keep.json");
}

function sameSite(rootId: string | null, siteId: string): boolean {
  return !rootId || siteId === rootId;
}

/** Sites other than the installation root, and the plugin flags those sites had. */
export async function captureSubsitePluginKeep(pluginId?: string): Promise<SubsiteActivationKeep> {
  const rootId = await installationRootSiteId().catch(() => null);
  const active: SubsiteActivationKeep["active"] = [];
  const flags: SubsiteActivationKeep["flags"] = [];
  const subsites: string[] = [];
  if (!rootId) return { active, flags };
  if (pluginId && !PLUGIN_ID_RE.test(pluginId)) return { active, flags };

  await eachActiveSite(async (siteId) => {
    if (sameSite(rootId, siteId) || !SITE_ID_RE.test(siteId)) return;
    subsites.push(siteId);
    const db = await getDb();
    const rows = await db
      .query<{ plugin_id: string }>(
        pluginId
          ? "SELECT plugin_id FROM plugins WHERE site_id = ? AND plugin_id = ? AND status = 'active'"
          : "SELECT plugin_id FROM plugins WHERE site_id = ? AND status = 'active'",
        pluginId ? [siteId, pluginId] : [siteId],
      )
      .catch(() => []);
    for (const row of rows) {
      const id = String(row.plugin_id);
      if (!PLUGIN_ID_RE.test(id)) continue;
      active.push({ siteId, pluginId: id });
    }
  });

  let stored: Array<{ scope_id: string; meter_key: string; limit_value: number | string }> = [];
  try {
    const control = await getControlDb();
    stored = await control.query(
      pluginId
        ? "SELECT scope_id, meter_key, limit_value FROM quota_limits WHERE scope = 'site' AND meter_key = ?"
        : "SELECT scope_id, meter_key, limit_value FROM quota_limits WHERE scope = 'site' AND meter_key LIKE ?",
      pluginId ? [`${pluginId}${PLUGIN_ENABLED_SUFFIX}`] : [`%${PLUGIN_ENABLED_SUFFIX}`],
    );
  } catch {
    stored = [];
  }

  const seen = new Set<string>();
  for (const row of stored) {
    const siteId = String(row.scope_id);
    const key = String(row.meter_key);
    if (sameSite(rootId, siteId) || !SITE_ID_RE.test(siteId) || !key.endsWith(PLUGIN_ENABLED_SUFFIX)) continue;
    const id = key.slice(0, -PLUGIN_ENABLED_SUFFIX.length);
    if (!PLUGIN_ID_RE.test(id)) continue;
    const value = Number(row.limit_value);
    const limit = Number.isSafeInteger(value) && value >= 0 ? value : null;
    flags.push({ siteId, key, limit });
    seen.add(`${siteId}\n${key}`);
  }

  /**
   * A flag that was never stored is on. Remember that for the plugin being
   * updated, and on a core update for every plugin installed on the main site,
   * so writing 0 is put back to "not stored" instead of left off.
   */
  const watched = new Set<string>(active.map((item) => item.pluginId));
  if (pluginId) watched.add(pluginId);
  else {
    try {
      const control = await getControlDb();
      const rows = await control.query<{ plugin_id: string }>("SELECT plugin_id FROM plugins WHERE site_id = ?", [rootId]);
      for (const row of rows) {
        const id = String(row.plugin_id);
        if (PLUGIN_ID_RE.test(id)) watched.add(id);
      }
    } catch {
      // The main site has no plugin table yet.
    }
  }
  for (const siteId of subsites) {
    for (const id of watched) {
      const key = `${id}${PLUGIN_ENABLED_SUFFIX}`;
      if (seen.has(`${siteId}\n${key}`)) continue;
      flags.push({ siteId, key, limit: null });
    }
  }

  return { active, flags };
}

async function writeFlag(siteId: string, key: string, limit: number): Promise<void> {
  const control = await getControlDb();
  const stamp = sqlTimestamp();
  await control.run("DELETE FROM quota_limits WHERE scope = 'site' AND scope_id = ? AND meter_key = ?", [siteId, key]);
  await control.run(
    "INSERT INTO quota_limits (scope, scope_id, meter_key, limit_value, updated_at) VALUES ('site', ?, ?, ?, ?)",
    [siteId, key, limit, stamp],
  );
}

async function clearFlag(siteId: string, key: string): Promise<void> {
  const control = await getControlDb();
  await control.run("DELETE FROM quota_limits WHERE scope = 'site' AND scope_id = ? AND meter_key = ?", [siteId, key]);
}

/** Put subsite plugin rows and site flags back to the captured state when an update turned them off. */
export async function restoreSubsitePluginKeep(keep: SubsiteActivationKeep): Promise<void> {
  const rootId = await installationRootSiteId().catch(() => null);
  const bySite = new Map<string, string[]>();
  for (const item of keep.active) {
    if (!SITE_ID_RE.test(item.siteId) || !PLUGIN_ID_RE.test(item.pluginId) || sameSite(rootId, item.siteId)) continue;
    const list = bySite.get(item.siteId) ?? [];
    list.push(item.pluginId);
    bySite.set(item.siteId, list);
  }
  for (const [siteId, pluginIds] of bySite) {
    await eachActiveSite(async () => {
      const db = await getDb();
      for (const pluginId of pluginIds) {
        const rows = await db
          .query<{ status: string }>("SELECT status FROM plugins WHERE site_id = ? AND plugin_id = ? LIMIT 1", [siteId, pluginId])
          .catch(() => []);
        const row = rows[0];
        if (!row || row.status === "active") continue;
        await db.run("UPDATE plugins SET status = 'active', updated_at = ? WHERE site_id = ? AND plugin_id = ?", [
          sqlTimestamp(),
          siteId,
          pluginId,
        ]);
        console.error("[justflows] restored subsite plugin activation", JSON.stringify({ siteId, pluginId }));
      }
    }, { siteId });
  }

  for (const flag of keep.flags) {
    if (!SITE_ID_RE.test(flag.siteId) || sameSite(rootId, flag.siteId)) continue;
    if (!flag.key.endsWith(PLUGIN_ENABLED_SUFFIX)) continue;
    const pluginId = flag.key.slice(0, -PLUGIN_ENABLED_SUFFIX.length);
    if (!PLUGIN_ID_RE.test(pluginId)) continue;
    if (flag.limit !== null && flag.limit <= 0) continue;
    let current: number | null = null;
    try {
      const control = await getControlDb();
      const rows = await control.query<{ limit_value: number | string }>(
        "SELECT limit_value FROM quota_limits WHERE scope = 'site' AND scope_id = ? AND meter_key = ? LIMIT 1",
        [flag.siteId, flag.key],
      );
      if (rows[0]) {
        const value = Number(rows[0].limit_value);
        current = Number.isSafeInteger(value) && value >= 0 ? value : 0;
      }
    } catch {
      continue;
    }
    if (!flagMustStayOn(flag.limit, current)) continue;
    if (flag.limit === null) await clearFlag(flag.siteId, flag.key);
    else await writeFlag(flag.siteId, flag.key, flag.limit);
    console.error("[justflows] restored subsite plugin flag", JSON.stringify({ siteId: flag.siteId, key: flag.key }));
  }
}

async function reloadKeptPlugins(pluginId?: string): Promise<void> {
  const { activatePluginsKeptOnOtherSites } = await import("./plugin-runtime.js");
  await activatePluginsKeptOnOtherSites(pluginId);
}

/**
 * Run a core or plugin update without leaving another site's plugin off.
 * The hold blocks flag and status writes. Anything that still gets through
 * is put back from the snapshot taken before `run`.
 */
export async function retainSubsiteActivations<T>(pluginId: string | undefined, run: () => Promise<T>): Promise<T> {
  const keep = await captureSubsitePluginKeep(pluginId);
  lockSubsiteActivations();
  try {
    return await run();
  } finally {
    try {
      await restoreSubsitePluginKeep(keep);
      await reloadKeptPlugins(pluginId);
      await restoreSubsitePluginKeep(keep);
    } catch (err) {
      const message = err instanceof Error ? err.message : "failed";
      console.error("[justflows] subsite plugin state could not be restored:", JSON.stringify(message.replace(/[\r\n]/g, " ")));
    } finally {
      unlockSubsiteActivations();
    }
  }
}

function parseKeep(raw: unknown): SubsiteActivationKeep | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as { active?: unknown; flags?: unknown };
  if (!Array.isArray(body.active) || !Array.isArray(body.flags)) return null;
  const active: SubsiteActivationKeep["active"] = [];
  for (const item of body.active) {
    if (!item || typeof item !== "object") continue;
    const row = item as { siteId?: unknown; pluginId?: unknown };
    if (typeof row.siteId !== "string" || typeof row.pluginId !== "string") continue;
    if (!SITE_ID_RE.test(row.siteId) || !PLUGIN_ID_RE.test(row.pluginId)) continue;
    active.push({ siteId: row.siteId, pluginId: row.pluginId });
  }
  const flags: SubsiteActivationKeep["flags"] = [];
  for (const item of body.flags) {
    if (!item || typeof item !== "object") continue;
    const row = item as { siteId?: unknown; key?: unknown; limit?: unknown };
    if (typeof row.siteId !== "string" || typeof row.key !== "string") continue;
    if (!SITE_ID_RE.test(row.siteId) || !row.key.endsWith(PLUGIN_ENABLED_SUFFIX)) continue;
    const pluginId = row.key.slice(0, -PLUGIN_ENABLED_SUFFIX.length);
    if (!PLUGIN_ID_RE.test(pluginId)) continue;
    const limit = row.limit === null ? null : typeof row.limit === "number" && Number.isSafeInteger(row.limit) && row.limit >= 0 ? row.limit : null;
    if (row.limit !== null && limit === null) continue;
    flags.push({ siteId: row.siteId, key: row.key, limit });
  }
  return { active, flags };
}

/** Remember subsite activations before a core update replaces the running release. */
export async function saveSubsiteActivationKeep(): Promise<void> {
  const keep = await captureSubsitePluginKeep();
  if (keep.active.length === 0 && keep.flags.length === 0) {
    discardSubsiteActivationKeep();
    return;
  }
  const file = keepPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(keep));
  fs.renameSync(tmp, file);
}

function readKeepFile(): SubsiteActivationKeep | null {
  const file = keepPath();
  try {
    /** Check and read through one handle, so the file cannot be swapped in between. */
    const fd = openNoFollowSync(file, fs.constants.O_RDONLY);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > MAX_KEEP_BYTES) return null;
      return parseKeep(JSON.parse(fs.readFileSync(fd, "utf8")) as unknown);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function discardSubsiteActivationKeep(): void {
  fs.rmSync(keepPath(), { force: true });
}

/**
 * The next boot after a core update. Holds the lock across plugin activation,
 * then puts back anything the new build turned off and drops the file.
 */
export async function beginCoreUpdateSubsiteKeep(): Promise<SubsiteActivationKeep | null> {
  const keep = readKeepFile();
  if (!keep) return null;
  lockSubsiteActivations();
  return keep;
}

export async function finishCoreUpdateSubsiteKeep(keep: SubsiteActivationKeep): Promise<void> {
  try {
    await restoreSubsitePluginKeep(keep);
    await reloadKeptPlugins();
    await restoreSubsitePluginKeep(keep);
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed";
    console.error("[justflows] subsite plugin state could not be restored:", JSON.stringify(message.replace(/[\r\n]/g, " ")));
  } finally {
    unlockSubsiteActivations();
    discardSubsiteActivationKeep();
  }
}

/** A core update that did not restart puts the snapshot back in this process. */
export async function restoreSubsiteActivationKeepFile(): Promise<void> {
  const keep = readKeepFile();
  if (!keep) {
    discardSubsiteActivationKeep();
    return;
  }
  lockSubsiteActivations();
  try {
    await restoreSubsitePluginKeep(keep);
  } finally {
    unlockSubsiteActivations();
    discardSubsiteActivationKeep();
  }
}
