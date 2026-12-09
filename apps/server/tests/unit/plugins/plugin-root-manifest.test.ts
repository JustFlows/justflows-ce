// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

let root: string | null = "root-site";
const rootRows = [
  {
    plugin_id: "justflows.shop",
    version: "0.3.3",
    manifest: JSON.stringify({ id: "justflows.shop", installedPath: "/jf/packages-installed/plugins/justflows.shop/0.3.3/new" }),
  },
];
const query = vi.fn(async () => rootRows);

vi.mock("../../../src/lib/tenancy/registry.js", () => ({
  installationRootSiteId: async () => root,
}));
vi.mock("../../../src/lib/database/db.js", () => ({
  getControlDb: async () => ({ query }),
}));

vi.mock("../../../src/lib/tenancy/multisite.js", () => ({ multisiteEnabled: () => true }));

const { clearRootPluginCache, manifestHasNetworkPages, networkAdminPlugins, networkOnlyManifest, withRootPluginManifests } = await import(
  "../../../src/lib/plugins/plugin-root-manifest.js"
);

const staleShop = {
  plugin_id: "justflows.shop",
  version: "0.1.2",
  manifest: { id: "justflows.shop", installedPath: "/jf/packages-installed/plugins/justflows.shop/0.1.2/old" },
};

describe("withRootPluginManifests", () => {
  beforeEach(() => {
    root = "root-site";
    query.mockClear();
    clearRootPluginCache();
  });

  it("gives another site the main site's version and install path", async () => {
    const [row] = await withRootPluginManifests("tenant-site", [staleShop]);
    expect(row?.version).toBe("0.3.3");
    expect(row?.manifest).toEqual({
      id: "justflows.shop",
      installedPath: "/jf/packages-installed/plugins/justflows.shop/0.3.3/new",
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("FROM plugins WHERE site_id = ?"), ["root-site"]);
  });

  it("leaves the main site's own rows alone", async () => {
    const rows = [staleShop];
    expect(await withRootPluginManifests("root-site", rows)).toBe(rows);
  });

  it("keeps a row the main site has no row for", async () => {
    const helpdesk = { plugin_id: "justflows.helpdesk", manifest: "{\"id\":\"justflows.helpdesk\"}" };
    expect(await withRootPluginManifests("tenant-site", [helpdesk])).toEqual([helpdesk]);
  });

  it("reads the main site's rows once for several sites until cleared", async () => {
    await withRootPluginManifests("tenant-a", [staleShop]);
    await withRootPluginManifests("tenant-b", [staleShop]);
    expect(query).toHaveBeenCalledTimes(1);
    clearRootPluginCache();
    await withRootPluginManifests("tenant-a", [staleShop]);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("keeps the site's rows when there is no installation root", async () => {
    root = null;
    expect(await withRootPluginManifests("tenant-site", [staleShop])).toEqual([staleShop]);
  });
});

describe("network admin pages", () => {
  const review = {
    id: "justflows.review",
    permissions: ["admin:extend", "platform:network"],
    adminMenu: [{ id: "verify", label: "Verify", network: true }, { id: "queue", label: "Queue", domain: "platform" }],
  };

  it("need platform:network, admin:extend, and a network menu item", () => {
    expect(manifestHasNetworkPages(review)).toBe(true);
    expect(manifestHasNetworkPages({ ...review, permissions: ["admin:extend"] })).toBe(false);
    expect(manifestHasNetworkPages({ ...review, adminMenu: [{ id: "queue", label: "Queue" }] })).toBe(false);
  });

  it("also come from a network Home card alone", () => {
    const card = { id: "verify", title: "Verify", app: "verify", network: true };
    expect(manifestHasNetworkPages({ ...review, adminMenu: [], dashboardPanels: [card] })).toBe(true);
    expect(manifestHasNetworkPages({ ...review, adminMenu: [], dashboardPanels: [{ ...card, network: undefined }] })).toBe(false);
  });

  it("keep only the network Home cards for another site", () => {
    const trimmed = networkOnlyManifest({
      ...review,
      dashboardPanels: [
        { id: "queue", title: "Queue", app: "queue" },
        { id: "verify", title: "Verify", app: "verify", placement: "top", network: true },
      ],
    });
    expect(trimmed.dashboardPanels).toEqual([{ id: "verify", title: "Verify", app: "verify", placement: "top", network: true }]);
    expect(networkOnlyManifest({ ...review, dashboardPanels: [{ id: "queue", title: "Queue", app: "queue" }] }).dashboardPanels).toBeUndefined();
  });

  it("come from plugins active on the main site, and not on the main site itself", async () => {
    root = "root-site";
    clearRootPluginCache();
    query.mockResolvedValueOnce([
      { plugin_id: "justflows.review", version: "1.0.0", manifest: JSON.stringify(review), status: "active" },
      { plugin_id: "justflows.off", version: "1.0.0", manifest: JSON.stringify({ ...review, id: "justflows.off" }), status: "inactive" },
    ] as never);
    expect((await networkAdminPlugins("tenant-site")).map((row) => row.plugin_id)).toEqual(["justflows.review"]);
    expect(await networkAdminPlugins("root-site")).toEqual([]);
  });

  it("show another site only the network pages and the admin routes they open", () => {
    const trimmed = networkOnlyManifest({
      ...review,
      apiNamespace: "review",
      adminMenu: [
        { id: "queue", label: "Queue", domain: "platform" },
        { id: "settings", label: "Settings", path: "configuration", domain: "platform" },
        { id: "card", label: "Card", path: "workspace", domain: "platform", listed: false },
        { id: "verify", label: "Verify", path: "verify", network: true },
      ],
      adminApp: {
        dir: "admin",
        locales: { en: "locales/en.json" },
        routes: [{ entry: "index.html" }, { path: "configuration", entry: "index.html" }, { path: "workspace", entry: "index.html" }, { path: "verify", entry: "index.html" }],
      },
      workspacePanels: [{ id: "policy", title: "Policy", app: "workspace" }],
      settingsSchema: { keep: { type: "boolean", label: "Keep" } },
    });
    expect(trimmed.adminMenu).toEqual([{ id: "verify", label: "Verify", path: "verify", network: true }]);
    expect((trimmed.adminApp as { routes: unknown[] }).routes).toEqual([{ path: "verify", entry: "index.html" }]);
    expect(trimmed.apiNamespace).toBe("review");
    expect(trimmed.workspacePanels).toBeUndefined();
    expect(trimmed.settingsSchema).toBeUndefined();
  });
});
