// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "jf-network-admin-"));
fs.mkdirSync(path.join(checkout, "admin"));
fs.writeFileSync(path.join(checkout, "admin", "index.html"), "<!DOCTYPE html>");
/** The checkout on disk lists every route; the host refreshes a developer checkout's adminApp from here. */
fs.writeFileSync(
  path.join(checkout, "justflows.json"),
  JSON.stringify({
    adminApp: {
      dir: "admin",
      routes: [{ entry: "index.html" }, { path: "configuration", entry: "index.html" }, { path: "workspace", entry: "index.html" }, { path: "verify", entry: "index.html" }],
    },
  }),
);

vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => ({ query: async () => [] }) }));
vi.mock("../../../src/lib/plugins/plugin-multisite.js", () => ({ syncSubsitePluginCopies: async () => false }));
/** A developer checkout's stored manifest, with relative paths. */
const checkoutRow = {
  plugin_id: "acme.review",
  manifest: {
    permissions: ["admin:extend", "platform:network"],
    bundledPath: checkout,
    adminMenu: [{ id: "verify", label: "Verify", path: "verify", network: true }],
    adminApp: { dir: "admin", routes: [{ path: "verify", entry: "index.html" }] },
  },
};
/** An installed package's stored manifest: the SDK saved every path resolved. */
const installedRow = {
  plugin_id: "acme.review",
  manifest: {
    permissions: ["admin:extend", "platform:network"],
    installedPath: checkout,
    adminMenu: [{ id: "verify", label: "Verify", path: "/admin/plugins/acme.review/verify", network: true }],
    adminApp: { dir: "admin", routes: [{ path: "/admin/plugins/acme.review/verify", entry: "index.html" }] },
  },
};
let networkRows: unknown[] = [checkoutRow];

vi.mock("../../../src/lib/plugins/plugin-root-manifest.js", () => ({
  withRootPluginManifests: async (_siteId: string, rows: unknown[]) => rows,
  networkAdminPlugins: async () => networkRows,
}));

const { clearPluginAdminAppCache, getPluginAdminRoutes } = await import("../../../src/lib/plugins/plugin-admin-app.js");

afterAll(() => fs.rmSync(checkout, { recursive: true, force: true }));

describe("network admin pages on another site", () => {
  it("serve only the network routes, even when a developer checkout lists more on disk", async () => {
    clearPluginAdminAppCache();
    const routes = await getPluginAdminRoutes("tenant-site");
    expect(routes.map((route) => route.path)).toEqual(["/admin/plugins/acme.review/verify"]);
  });

  it("serve the network routes of an installed package, whose stored paths are already resolved", async () => {
    networkRows = [installedRow];
    clearPluginAdminAppCache();
    const routes = await getPluginAdminRoutes("tenant-site");
    expect(routes.map((route) => route.path)).toEqual(["/admin/plugins/acme.review/verify"]);
    networkRows = [checkoutRow];
  });
});
