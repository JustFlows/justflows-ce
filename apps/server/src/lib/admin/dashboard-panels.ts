// SPDX-License-Identifier: MIT

import { DashboardPanelSchema, type PluginDashboardPanel } from "@justflows/sdk";
import { appPanelsFromManifest, listFromActiveManifests, type AppPanelEntry } from "./app-panels.js";

/** A Home card from an active plugin, as the admin receives it. */
export type DashboardPanelEntry = AppPanelEntry<PluginDashboardPanel>;

/** Keep the Home cards a stored manifest declares that still match the schema. */
export function dashboardPanelsFromManifest(manifest: Record<string, unknown>, pluginId: string): DashboardPanelEntry[] {
  return appPanelsFromManifest(manifest, pluginId, "dashboardPanels", DashboardPanelSchema, 3);
}

/** Home cards of the plugins active on a site, in plugin id order. */
export function listDashboardPanels(siteId: string): Promise<DashboardPanelEntry[]> {
  return listFromActiveManifests(siteId, dashboardPanelsFromManifest);
}
