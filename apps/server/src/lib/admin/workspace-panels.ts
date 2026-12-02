// SPDX-License-Identifier: MIT

import { WorkspacePanelSchema, type PluginWorkspacePanel } from "@justflows/sdk";
import { appPanelsFromManifest, listFromActiveManifests, type AppPanelEntry } from "./app-panels.js";

/** A Platform → Workspace card from an active plugin, as the admin receives it. */
export type WorkspacePanelEntry = AppPanelEntry<PluginWorkspacePanel>;

/**
 * Keep the workspace panels a stored manifest declares that still match the
 * schema. A plugin without `admin:extend` adds none.
 */
export function workspacePanelsFromManifest(manifest: Record<string, unknown>, pluginId: string): WorkspacePanelEntry[] {
  return appPanelsFromManifest(manifest, pluginId, "workspacePanels", WorkspacePanelSchema, 5);
}

/** Workspace panels of the plugins active on a site, in plugin id order. */
export function listWorkspacePanels(siteId: string): Promise<WorkspacePanelEntry[]> {
  return listFromActiveManifests(siteId, workspacePanelsFromManifest);
}
