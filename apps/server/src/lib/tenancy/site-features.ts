// SPDX-License-Identifier: MIT

import { PLUGIN_ID_RE, pluginAdminBasePath } from "@justflows/sdk";
import type { RequestHandler } from "express";
import { getTenantContext, type TenantRequestContext } from "./context.js";
import { enforceQuota, listMeterDefinitions, quotaLimitMap, type QuotaMeterDefinition } from "./quotas.js";

/** A site feature. Off (stored 0) hides the admin paths and blocks the feature. Absent stays on. */
export interface SiteFeature {
  key: string;
  paths: readonly string[];
}

export const SITE_FEATURES: readonly SiteFeature[] = [
  { key: "feature.comments", paths: ["/admin/comments"] },
  { key: "feature.themeUpload", paths: [] },
  { key: "feature.design", paths: ["/admin/design"] },
  { key: "feature.roles", paths: [] },
  { key: "feature.responsiveImages", paths: [] },
  { key: "feature.securityAdvanced", paths: ["/admin/settings/security/advanced"] },
  { key: "feature.securityHeaders", paths: ["/admin/settings/security/headers", "/admin/settings/security/header-grade"] },
  { key: "feature.securityAdminPath", paths: ["/admin/settings/security/admin-path"] },
  { key: "feature.securityAudit", paths: ["/admin/settings/security/audit"] },
  { key: "feature.customCode", paths: ["/admin/settings/security/custom-code"] },
  { key: "feature.pwa", paths: ["/admin/settings/pwa"] },
  { key: "feature.redirects", paths: ["/admin/settings/redirects"] },
  { key: "feature.permalinks", paths: ["/admin/settings/permalinks"] },
  { key: "feature.placeholders", paths: ["/admin/settings/placeholders"] },
  { key: "feature.emails", paths: ["/admin/settings/emails"] },
  { key: "feature.languages", paths: ["/admin/settings/languages"] },
  { key: "feature.webhooks", paths: ["/admin/settings/webhooks"] },
  { key: "feature.api", paths: ["/admin/settings/api"] },
  { key: "feature.ai", paths: ["/admin/settings/ai"] },
  { key: "feature.mcp", paths: [] },
  { key: "feature.cdn", paths: ["/admin/settings/cdn"] },
  { key: "feature.trash", paths: ["/admin/trash"] },
  { key: "feature.tools", paths: ["/admin/settings/tools", "/admin/settings/backups"] },
  { key: "feature.plugins", paths: ["/admin/plugins"] },
  { key: "feature.customDomains", paths: ["/admin/settings/domains"] },
  { key: "feature.managedDns", paths: [] },
];

/** Plan switch for a website's own private-file storage; off hides Settings → Storage there. */
export const OWN_STORAGE_FEATURE = "feature.ownStorage";
export const STORAGE_ADMIN_PATH = "/admin/settings/storage";

async function isRootSite(siteId: string): Promise<boolean> {
  const { installationRootSiteId } = await import("./registry.js");
  const rootId = await installationRootSiteId().catch(() => null);
  return !rootId || rootId === siteId;
}

/** Admin paths hidden because this website turned the feature off. */
export async function disabledAdminPaths(siteId: string): Promise<string[]> {
  const limits = await quotaLimitMap("site", siteId);
  const paths = disabledPathsFromLimits(limits);
  // Storage is the platform's own connection on the root site, so only other sites lose the page.
  if (limits.get(OWN_STORAGE_FEATURE) === 0 && !(await isRootSite(siteId))) paths.push(STORAGE_ADMIN_PATH);
  const { cachedDomainSettings } = await import("../domains/domain-settings.js");
  if (!(await cachedDomainSettings()).enabled) paths.push("/admin/settings/domains");
  return paths;
}

/** Feature keys stored as off, so in-page controls can be removed. */
export async function disabledFeatureKeys(siteId: string): Promise<string[]> {
  const limits = await quotaLimitMap("site", siteId);
  return SITE_FEATURES.filter((feature) => limits.get(feature.key) === 0).map((feature) => feature.key);
}

/** Suffix of a plugin's own site switch, such as `justflows.example.enabled`. */
const PLUGIN_FEATURE_SUFFIX = ".enabled";

function disabledPathsFromLimits(limits: Map<string, number>): string[] {
  const paths: string[] = [];
  for (const feature of SITE_FEATURES) {
    if (limits.get(feature.key) === 0) paths.push(...feature.paths);
  }
  /** A plugin's `<plugin id>.enabled` switch stored as off hides that plugin's admin pages. */
  for (const [key, value] of limits) {
    if (value !== 0 || !key.endsWith(PLUGIN_FEATURE_SUFFIX)) continue;
    const pluginId = key.slice(0, -PLUGIN_FEATURE_SUFFIX.length);
    if (PLUGIN_ID_RE.test(pluginId)) paths.push(pluginAdminBasePath(pluginId));
  }
  return paths;
}

/**
 * Plugin ids whose `<plugin id>.enabled` switch is stored off.
 * A missing value stays on, including a flag declared `whenUnset: "off"`, matching route checks.
 */
export function pluginIdsTurnedOff(
  limits: ReadonlyMap<string, number>,
  meters: readonly Pick<QuotaMeterDefinition, "key" | "unit" | "whenUnset">[],
): ReadonlySet<string> {
  const off = new Set<string>();
  for (const meter of meters) {
    if (meter.unit !== "flag" || !meter.key.endsWith(PLUGIN_FEATURE_SUFFIX) || !limits.has(meter.key)) continue;
    const pluginId = meter.key.slice(0, -PLUGIN_FEATURE_SUFFIX.length);
    if (!PLUGIN_ID_RE.test(pluginId)) continue;
    const stored = limits.get(meter.key) ?? 0;
    const disabled = meter.whenUnset === "off" ? stored <= 0 : stored === 0;
    if (disabled) off.add(pluginId);
  }
  return off;
}

/**
 * Plugins off on this website: stored off by their `<plugin id>.enabled`
 * switch, or held for the site's workspace (`workspace_plugin_holds`). Site
 * hooks, per-site jobs, agent tools, and inbound mail all read this one set.
 */
export async function pluginsTurnedOff(siteId: string): Promise<ReadonlySet<string>> {
  const { heldPluginsForSite } = await import("./plugin-holds.js");
  const held = await heldPluginsForSite(siteId);
  const meters = listMeterDefinitions("site");
  if (!meters.some((meter) => meter.unit === "flag" && meter.key.endsWith(PLUGIN_FEATURE_SUFFIX))) return new Set(held.keys());
  const off = new Set(pluginIdsTurnedOff(await quotaLimitMap("site", siteId), meters));
  for (const pluginId of held.keys()) off.add(pluginId);
  return off;
}

/**
 * Whether this plugin's hook may run for the request.
 * A site switch stored off skips site handlers. A network handler from the main site still runs.
 * No allowlist means nothing is skipped, the same as before the switch was loaded.
 */
export function allowPluginHook(
  pluginId: string,
  siteId: string,
  scope: "site" | "network",
  current: Pick<TenantRequestContext, "siteId" | "activePluginIds" | "networkPluginIds" | "disabledPluginIds"> | undefined,
): boolean {
  if (!current || current.siteId !== siteId || current.activePluginIds === null) return true;
  if (scope !== "network" && current.disabledPluginIds?.has(pluginId)) return false;
  if (current.activePluginIds.has(pluginId)) return true;
  return scope === "network" && current.networkPluginIds?.has(pluginId) === true;
}

/** True when the feature is allowed. No site, or no stored 0, means allowed. */
export async function siteFeatureEnabled(key: string, siteId?: string | null): Promise<boolean> {
  const id = siteId || getTenantContext()?.siteId;
  if (!id) return true;
  const block = await enforceQuota(key, id, 0);
  return block === null;
}

/** Block a route when the current website has this feature turned off. */
export function requireSiteFeature(key: string): RequestHandler {
  return (req, res, next) => {
    const siteId = req.session?.siteId || getTenantContext()?.siteId;
    if (!siteId) {
      next();
      return;
    }
    void enforceQuota(key, siteId, 0)
      .then((block) => {
        if (!block) {
          next();
          return;
        }
        res.status(block.status).json({ error: block.error, code: block.code, meter: block.meter });
      })
      .catch(next);
  };
}
