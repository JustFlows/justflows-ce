// SPDX-License-Identifier: MIT

import { DashboardPanelSchema, type PluginDashboardPanel } from "@justflows/sdk";
import { pluginRouteUrl } from "./admin-menu.js";
import { appPanelsFromManifest, listFromActiveManifests, type AppPanelEntry } from "./app-panels.js";

/**
 * A Home card from an active plugin, as the admin receives it. `visibilityUrl`
 * is where the admin asks whether to load it, from the card's `visibility`.
 */
export type DashboardPanelEntry = AppPanelEntry<PluginDashboardPanel> & { visibilityUrl?: string };

/** Keep the Home cards a stored manifest declares that still match the schema. */
export function dashboardPanelsFromManifest(manifest: Record<string, unknown>, pluginId: string): DashboardPanelEntry[] {
  const namespace = typeof manifest.apiNamespace === "string" ? manifest.apiNamespace : undefined;
  return appPanelsFromManifest(manifest, pluginId, "dashboardPanels", DashboardPanelSchema, 3).map((panel) => {
    const visibilityUrl = panel.visibility ? pluginRouteUrl(pluginId, namespace, panel.visibility) : null;
    return visibilityUrl ? { ...panel, visibilityUrl } : panel;
  });
}

/**
 * Home cards of the plugins active on a site, in plugin id order, then the
 * `network: true` cards of plugins the main site runs for every site.
 */
export async function listDashboardPanels(siteId: string): Promise<DashboardPanelEntry[]> {
  const own = await listFromActiveManifests(siteId, dashboardPanelsFromManifest);
  const present = new Set(own.map((panel) => panel.pluginId));
  const { networkAdminPlugins } = await import("../plugins/plugin-root-manifest.js");
  const network = (await networkAdminPlugins(siteId).catch(() => []))
    .filter((row) => !present.has(row.plugin_id))
    .flatMap((row) => dashboardPanelsFromManifest(row.manifest, row.plugin_id));
  return [...own, ...network];
}
