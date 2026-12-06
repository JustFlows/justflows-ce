// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

const own = { id: "today", title: "Today", app: "dashboard" };
const network = { id: "verify", title: "Verify", app: "verify", placement: "top", network: true };
const manifest = (panel: Record<string, unknown>) => ({ permissions: ["admin:extend", "platform:network"], dashboardPanels: [panel] });

vi.mock("../../../src/lib/admin/app-panels.js", async (original) => ({
  ...(await original<typeof import("../../../src/lib/admin/app-panels.js")>()),
  listFromActiveManifests: async (_siteId: string, read: (manifest: Record<string, unknown>, pluginId: string) => unknown[]) => [
    ...read(manifest(own), "acme.shop"),
  ],
}));
vi.mock("../../../src/lib/plugins/plugin-root-manifest.js", () => ({
  networkAdminPlugins: async () => [
    { plugin_id: "acme.review", manifest: manifest(network) },
    { plugin_id: "acme.shop", manifest: manifest({ ...own, id: "again", network: true }) },
  ],
}));

const { listDashboardPanels } = await import("../../../src/lib/admin/dashboard-panels.js");

describe("listDashboardPanels on another site", () => {
  it("adds the main site's network Home cards after the site's own, once per plugin", async () => {
    const panels = await listDashboardPanels("tenant-site");
    expect(panels.map((panel) => `${panel.pluginId}:${panel.id}`)).toEqual(["acme.shop:today", "acme.review:verify"]);
    expect(panels[1]).toMatchObject({ placement: "top", network: true });
  });
});
