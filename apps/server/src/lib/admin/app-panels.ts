// SPDX-License-Identifier: MIT

import type { z } from "zod";
import { activePluginManifests, catalogsFromManifest } from "./editor-panels.js";

/** A panel an active plugin fills with its own admin app, as the admin receives it. */
export type AppPanelEntry<Panel> = Panel & {
  pluginId: string;
  catalogs?: Record<string, string>;
};

/** Manifest fields that declare admin-app panels, each with its own schema and limit. */
export type AppPanelField = "workspacePanels" | "dashboardPanels";

/**
 * Keep the panels a stored manifest declares in `field` that still match
 * `schema`. Manifests are stored JSON that may predate the schema, so each
 * panel is re-checked; a plugin without `admin:extend` adds none.
 */
export function appPanelsFromManifest<Schema extends z.ZodType>(
  manifest: Record<string, unknown>,
  pluginId: string,
  field: AppPanelField,
  schema: Schema,
  max: number,
): AppPanelEntry<z.infer<Schema>>[] {
  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  const declared = manifest[field];
  if (!permissions.includes("admin:extend") || !Array.isArray(declared)) return [];
  const catalogs = catalogsFromManifest(manifest, pluginId);
  const out: AppPanelEntry<z.infer<Schema>>[] = [];
  for (const raw of declared.slice(0, max)) {
    const parsed = schema.safeParse(raw);
    if (parsed.success) out.push({ ...(parsed.data as object), pluginId, ...(catalogs ? { catalogs } : {}) } as AppPanelEntry<z.infer<Schema>>);
  }
  return out;
}

/** What `fromManifest` reads from each plugin active on a site (panels, search actions), in plugin id order. */
export async function listFromActiveManifests<Entry>(
  siteId: string,
  fromManifest: (manifest: Record<string, unknown>, pluginId: string) => Entry[],
): Promise<Entry[]> {
  const panels: Entry[] = [];
  for (const { pluginId, manifest } of await activePluginManifests(siteId)) {
    panels.push(...fromManifest(manifest, pluginId));
  }
  return panels;
}
