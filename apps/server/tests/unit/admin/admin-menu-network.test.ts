// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: [] as Array<{ plugin_id: string; status: string; manifest: Record<string, unknown> }>,
  network: [] as Array<{ plugin_id: string; manifest: Record<string, unknown> }>,
  root: false,
}));

vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => ({ query: async () => mocks.rows }) }));
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  ensurePluginRuntime: async () => {},
  getPluginLoader: () => ({ capabilityRegistry: { all: () => [] } }),
  getRuntimeHooks: () => ({ applyFilter: async (_name: string, items: unknown[]) => items }),
}));
vi.mock("../../../src/lib/plugins/plugin-admin-app.js", () => ({
  getPluginAdminRoutes: async () => [],
  getPluginAdminCatalogFiles: async () => new Map(),
}));
vi.mock("../../../src/lib/plugins/plugin-root-manifest.js", () => ({ networkAdminPlugins: async () => mocks.network }));
vi.mock("../../../src/lib/tenancy/registry.js", () => ({ isInstallationRootSite: async () => mocks.root }));

const { listPluginAdminMenu } = await import("../../../src/lib/admin/admin-menu.js");

const review = {
  permissions: ["admin:extend", "platform:network"],
  adminMenu: [
    { id: "verify", label: "Verification", path: "verify", network: true },
    { id: "queue", label: "KYC", path: "queue", domain: "platform" },
    { id: "settings-page", label: "Internal", path: "internal" },
  ],
};

beforeEach(() => {
  mocks.rows = [];
  mocks.network = [];
  mocks.root = false;
});

describe("network admin pages", () => {
  it("list only a main-site plugin's network pages on another site", async () => {
    mocks.network = [{ plugin_id: "justflows.review", manifest: review }];
    const menu = await listPluginAdminMenu("site-sub");
    expect(menu.map((item) => item.path)).toEqual(["/admin/plugins/justflows.review/verify"]);
    expect(menu[0]?.network).toBe(true);
  });
});

describe("the Platform group", () => {
  it("keeps a plugin's platform pages on the main site", async () => {
    mocks.root = true;
    mocks.rows = [{ plugin_id: "justflows.review", status: "active", manifest: review }];
    const menu = await listPluginAdminMenu("root-site");
    expect(menu.find((item) => item.id === "queue")?.domain).toBe("platform");
  });

  it("drops them on any other site", async () => {
    mocks.rows = [{ plugin_id: "justflows.review", status: "active", manifest: review }];
    const menu = await listPluginAdminMenu("site-sub");
    expect(menu.some((item) => item.domain === "platform")).toBe(false);
    expect(menu.some((item) => item.id === "verify")).toBe(true);
  });
});
