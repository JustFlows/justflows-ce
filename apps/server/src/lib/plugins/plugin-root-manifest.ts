// SPDX-License-Identifier: MIT

import { getControlDb } from "../database/db.js";
import { installationRootSiteId } from "../tenancy/registry.js";
import { withPackageFields } from "./plugin-package-fields.js";

type RootPlugin = { version: string; manifest: Record<string, unknown>; active: boolean };
type RootPlugins = { rootId: string | null; plugins: Map<string, RootPlugin> };

const ROOT_PLUGINS_TTL_MS = 5000;
let rootPluginsCache: { at: number; value: Promise<RootPlugins> } | null = null;

function parseManifest(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return parseManifest(JSON.parse(value) as unknown);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * The main site's plugin rows, keyed by plugin id. Read on every request that
 * loads plugin files on another site, so cached briefly and dropped on any
 * plugin row write in this process. A failed read yields no root rows, and
 * callers then keep the site's own row.
 */
function rootPlugins(): Promise<RootPlugins> {
  const now = Date.now();
  if (rootPluginsCache && now - rootPluginsCache.at < ROOT_PLUGINS_TTL_MS) return rootPluginsCache.value;
  const value = (async (): Promise<RootPlugins> => {
    const plugins = new Map<string, RootPlugin>();
    try {
      const rootId = await installationRootSiteId();
      if (!rootId) return { rootId: null, plugins };
      const control = await getControlDb();
      const rows = await control.query<{ plugin_id: string; version: string; manifest: unknown; status: string }>(
        "SELECT plugin_id, version, manifest, status FROM plugins WHERE site_id = ?",
        [rootId],
      );
      for (const row of rows) {
        const manifest = parseManifest(row.manifest);
        if (manifest) plugins.set(String(row.plugin_id), { version: String(row.version), manifest: withPackageFields(manifest), active: row.status === "active" });
      }
      return { rootId, plugins };
    } catch {
      return { rootId: null, plugins };
    }
  })();
  rootPluginsCache = { at: now, value };
  return value;
}

/** The main site's installed plugins: plugin id to the manifest every site loads. */
export async function rootPluginManifests(): Promise<Map<string, Record<string, unknown>>> {
  const { plugins } = await rootPlugins();
  return new Map([...plugins].map(([id, plugin]) => [id, plugin.manifest]));
}

/** Drop the cached main-site rows after any plugin row is installed, updated, or removed. */
export function clearRootPluginCache(): void {
  rootPluginsCache = null;
}

/**
 * Only the main site installs plugins and decides which version runs. Another
 * site's row only records whether that site turned the plugin on; its stored
 * copy of the version and manifest can be stale, and its `installedPath` can
 * name a version folder that an update already deleted. For any site other than
 * the main site, each row's version and manifest are replaced with the main
 * site's, so the site loads the same build. Rows the main site has no row for
 * are returned unchanged.
 */
export async function withRootPluginManifests<T extends { plugin_id: string; manifest?: unknown; version?: string }>(
  siteId: string,
  rows: T[],
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const { rootId, plugins } = await rootPlugins();
  if (!rootId || rootId === siteId) return rows;
  return rows.map((row) => {
    const root = plugins.get(String(row.plugin_id));
    if (!root) return row;
    return "version" in row
      ? { ...row, version: root.version, manifest: root.manifest }
      : { ...row, manifest: root.manifest };
  });
}

/** The entries of a manifest list that are objects with `network: true`. */
function networkEntries(list: unknown): Record<string, unknown>[] {
  return (Array.isArray(list) ? list : []).filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && (item as { network?: unknown }).network === true,
  );
}

/** The manifest declares at least one admin menu item or Home card with `network: true`. */
export function manifestHasNetworkPages(manifest: Record<string, unknown>): boolean {
  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  if (!permissions.includes("platform:network") || !permissions.includes("admin:extend")) return false;
  return networkEntries(manifest.adminMenu).length > 0 || networkEntries(manifest.dashboardPanels).length > 0;
}

/**
 * The part of a network plugin's manifest another site sees: only its
 * `network: true` menu items and Home cards, and only the `adminApp` routes
 * those items open. Its main-site pages (operator screens, workspace cards)
 * stay off that site's menu and are not served there.
 */
export function networkOnlyManifest(manifest: Record<string, unknown>): Record<string, unknown> {
  const menu = networkEntries(manifest.adminMenu);
  const panels = networkEntries(manifest.dashboardPanels);
  const paths = new Set(menu.map((item) => (typeof item.path === "string" ? item.path : "")));
  const adminApp = manifest.adminApp && typeof manifest.adminApp === "object" ? (manifest.adminApp as Record<string, unknown>) : null;
  const routes = adminApp && Array.isArray(adminApp.routes)
    ? adminApp.routes.filter((route) => {
        const path = route && typeof route === "object" ? (route as { path?: unknown }).path : undefined;
        return Boolean(route) && paths.has(typeof path === "string" ? path : "");
      })
    : [];
  const trimmed: Record<string, unknown> = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => !(MAIN_SITE_ONLY_KEYS as readonly string[]).includes(key)),
  );
  trimmed.adminMenu = menu;
  if (panels.length) trimmed.dashboardPanels = panels;
  if (adminApp) trimmed.adminApp = { ...adminApp, routes };
  return trimmed;
}

/** Manifest keys that add main-site screens, cards, or settings, never shown on another site. */
const MAIN_SITE_ONLY_KEYS = ["editorPanels", "workspacePanels", "dashboardPanels", "setupSteps", "adminActions", "setupPath", "settingsSchema"] as const;

/**
 * Plugins active on the main site that list admin pages or Home cards on
 * every site (`network: true` menu items and cards, with `platform:network`),
 * trimmed to those. Empty on the main site itself, where they are ordinary active
 * plugins, and with multisite off.
 */
export async function networkAdminPlugins(siteId: string): Promise<{ plugin_id: string; manifest: Record<string, unknown> }[]> {
  const { multisiteEnabled } = await import("../tenancy/multisite.js");
  if (!multisiteEnabled()) return [];
  const { rootId, plugins } = await rootPlugins();
  if (!rootId || rootId === siteId) return [];
  const out: { plugin_id: string; manifest: Record<string, unknown> }[] = [];
  for (const [pluginId, plugin] of [...plugins].sort(([a], [b]) => a.localeCompare(b))) {
    if (plugin.active && manifestHasNetworkPages(plugin.manifest)) out.push({ plugin_id: pluginId, manifest: networkOnlyManifest(plugin.manifest) });
  }
  return out;
}
