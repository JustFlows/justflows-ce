// SPDX-License-Identifier: MIT

import { getDb } from "../database/db.js";
import { onTableWrite } from "../database/table-writes.js";

const SITE_PLUGINS_TTL_MS = 5000;
/** Bounded so a network with many sites cannot grow this without limit. */
const SITE_PLUGINS_MAX = 5000;
const sitePlugins = new Map<string, { at: number; value: Promise<Set<string>> }>();

/** Drop every site's cached list. Plugin rows change rarely. */
export function clearSitePluginCache(): void {
  sitePlugins.clear();
}

onTableWrite(["plugins"], clearSitePluginCache);

/**
 * Plugins active on this site, which gate its hooks and routes on every
 * request. Read through `getDb()`, so a site with its own database reads that
 * one. Cached briefly per site; a failed read is not cached and rejects, so
 * the caller can refuse the request.
 */
export function activeSitePluginIds(siteId: string): Promise<Set<string>> {
  const now = Date.now();
  const hit = sitePlugins.get(siteId);
  if (hit && now - hit.at < SITE_PLUGINS_TTL_MS) return hit.value;
  const value = (async () => {
    const db = await getDb();
    const rows = await db.query<{ plugin_id: string }>(
      "SELECT plugin_id FROM plugins WHERE site_id = ? AND status = 'active'",
      [siteId],
    );
    return new Set(rows.map((row) => String(row.plugin_id)));
  })();
  const entry = { at: now, value };
  sitePlugins.delete(siteId);
  sitePlugins.set(siteId, entry);
  if (sitePlugins.size > SITE_PLUGINS_MAX) sitePlugins.delete(sitePlugins.keys().next().value!);
  value.catch(() => {
    if (sitePlugins.get(siteId) === entry) sitePlugins.delete(siteId);
  });
  return value;
}
