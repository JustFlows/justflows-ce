// SPDX-License-Identifier: MIT

import { randomUUID } from "node:crypto";
import { getControlDb } from "../database/db.js";
import { getJfCache } from "../cache/jf-cache.js";
import { scopeCacheKeyTo } from "../cache/site-cache-key.js";
import { purgeCdnCache } from "../cdn/cdn-purge.js";
import { clearPluginAssetsCache } from "../plugins/plugin-assets.js";
import { clearStaticExport } from "../static-export/index.js";
import { getTenantContext, runWithTenant } from "./context.js";
import { installationRootSiteId } from "./registry.js";
import { withSiteUsers } from "./site-users.js";

const HOSTNAME = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const SITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SiteCacheFlushResult {
  /** True when a static export (files, on-demand pages, or deployed objects) was removed. */
  staticExportRemoved: boolean;
  /** Export folders that could not be cleared, with the reason. */
  staticExportErrors: string[];
}

export type SiteCacheFlushOutcome =
  | { ok: true; result: SiteCacheFlushResult }
  | { ok: false; status: number; error: string };

/**
 * Drop everything cached for one website, so its next visit renders from the
 * current code and data: its static export (each hostname's folder, on-demand
 * pages, deployed objects), its server cache entries, the plugin asset bundle
 * memo, and its pages at the CDN. Nothing is rebuilt here; pages render live
 * until the next export.
 */
export async function flushSiteCaches(siteId: string, actorId: string | null): Promise<SiteCacheFlushOutcome> {
  /** An empty cache prefix would wipe every site's entries. */
  if (!SITE_ID.test(siteId)) return { ok: false, status: 404, error: "That website was not found." };
  const control = await getControlDb();
  const hostnames = (
    await control.query<{ hostname: string }>(
      "SELECT hostname FROM site_domains WHERE site_id = ? ORDER BY is_primary DESC, hostname",
      [siteId],
    )
  )
    .map((row) => String(row.hostname).toLowerCase())
    .filter((hostname) => HOSTNAME.test(hostname) && !hostname.includes(".."));
  const rootSite = (await installationRootSiteId(control).catch(() => null)) === siteId;

  const scoped = await withSiteUsers(siteId, async () => {
    const base = getTenantContext()!;
    const result: SiteCacheFlushResult = { staticExportRemoved: false, staticExportErrors: [] };
    /**
     * A secondary site's export folder is named after the hostname it was
     * built under, so each hostname is cleared. The main site has one folder.
     */
    const contexts = rootSite
      ? [{ ...base, hostname: hostnames[0] ?? "", rootSite: true }]
      : hostnames.map((hostname) => ({ ...base, hostname, rootSite: false }));
    for (const context of contexts) {
      try {
        const cleared = await runWithTenant(context, () => clearStaticExport());
        if (cleared.removed) result.staticExportRemoved = true;
        if (!cleared.ok) result.staticExportErrors.push(`${context.hostname || siteId}: ${cleared.reason ?? "not cleared"}`);
      } catch (error) {
        result.staticExportErrors.push(`${context.hostname || siteId}: ${error instanceof Error ? error.message : "not cleared"}`);
      }
    }
    return result;
  });
  if (!scoped.ok) {
    return scoped.status === 409
      ? { ok: false, status: 409, error: "This website's caches cannot be flushed while it is provisioning or deleted." }
      : scoped;
  }

  await getJfCache().invalidate(scopeCacheKeyTo(siteId, ""));
  clearPluginAssetsCache();
  await purgeCdnCache({ siteId }).catch(() => undefined);

  const uuid = actorId && SITE_ID.test(actorId) ? actorId : null;
  await control
    .run(
      "INSERT INTO platform_audit (id, actor_id, action, target, detail, created_at) VALUES (?, ?, 'site.caches_flushed', ?, ?, ?)",
      [
        randomUUID(),
        uuid,
        siteId,
        `static_export=${scoped.value.staticExportRemoved ? "removed" : "none"}`,
        new Date().toISOString().replace("T", " ").replace(/\.\d+Z$/, ""),
      ],
    )
    .catch(() => console.error("[justflows] could not record the cache flush in the platform audit"));
  return { ok: true, result: scoped.value };
}
