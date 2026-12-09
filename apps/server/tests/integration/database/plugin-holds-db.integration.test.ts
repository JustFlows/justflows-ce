// SPDX-License-Identifier: MIT

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../src/lib/database/db.js";
import { runAllMigrations, type DbDriver } from "../../../src/lib/database/run-migrations.js";

vi.mock("../../../src/lib/tenancy/multisite.js", () => ({ multisiteEnabled: () => true, multisiteEnvFlag: () => true }));

const { EVERY_WORKSPACE, clearHold, clearWorkspaceHolds, heldPluginsForSite, listHolds, setHold } = await import(
  "../../../src/lib/tenancy/plugin-holds.js"
);

/**
 * Workspace plugin holds on a real database: one `*` row holds a plugin in
 * every workspace, a release lifts it for one workspace on all of its sites,
 * a delayed hold waits for its start time, and the root workspace is never held.
 *
 *   PLUGIN_HOLDS_TEST_DATABASE=1 DB_NAME=plugin_holds_test DB_DRIVER=postgres|mysql|mariadb \
 *   DB_HOST=… DB_PORT=… DB_USER=… DB_PASSWORD=… \
 *   pnpm vitest run tests/integration/database/plugin-holds-db.integration.test.ts
 */
const enabled = process.env.PLUGIN_HOLDS_TEST_DATABASE === "1" && process.env.DB_NAME === "plugin_holds_test";

describe.skipIf(!enabled)("workspace plugin holds on a real database", () => {
  const root = { tenant: randomUUID(), site: randomUUID() };
  const shop = { tenant: randomUUID(), siteOne: randomUUID(), siteTwo: randomUUID() };
  const other = { tenant: randomUUID(), site: randomUUID() };
  const PLUGIN = "justflows.store";

  beforeAll(async () => {
    const db = await getDb();
    await runAllMigrations(db, process.env.DB_DRIVER as DbDriver);
    const tenant = (id: string, slug: string) => db.run("INSERT INTO tenants (id, slug, name, status) VALUES (?, ?, ?, 'active')", [id, slug, slug]);
    const site = (id: string, tenantId: string, created: string) => db.run(
      "INSERT INTO sites (id, tenant_id, name, url, status, created_at) VALUES (?, ?, 'Site', ?, 'active', ?)",
      [id, tenantId, `https://${id}.example.test`, created],
    );
    await tenant(root.tenant, `root-${root.tenant.slice(0, 8)}`);
    await tenant(shop.tenant, `shop-${shop.tenant.slice(0, 8)}`);
    await tenant(other.tenant, `other-${other.tenant.slice(0, 8)}`);
    await site(root.site, root.tenant, "2000-01-01 00:00:00");
    await site(shop.siteOne, shop.tenant, "2024-01-01 00:00:00");
    await site(shop.siteTwo, shop.tenant, "2024-01-02 00:00:00");
    await site(other.site, other.tenant, "2024-01-03 00:00:00");
  }, 180_000);

  beforeEach(async () => {
    await (await getDb()).run("DELETE FROM workspace_plugin_holds");
  });

  afterAll(async () => {
    await (await getDb()).close();
  });

  it("holds every workspace with one row, but never the root workspace", async () => {
    await setHold({ tenantId: EVERY_WORKSPACE, pluginId: PLUGIN, reason: "Verify first", actionPath: "/admin/plugins/justflows.kyc" }, "plugin:justflows.kyc");
    for (const siteId of [shop.siteOne, shop.siteTwo, other.site]) {
      expect((await heldPluginsForSite(siteId)).get(PLUGIN)).toEqual({ pluginId: PLUGIN, reason: "Verify first", actionPath: "/admin/plugins/justflows.kyc" });
    }
    expect((await heldPluginsForSite(root.site)).size).toBe(0);
  });

  it("lifts the hold on both sites of an approved workspace and nowhere else", async () => {
    await setHold({ tenantId: EVERY_WORKSPACE, pluginId: PLUGIN }, "plugin:justflows.kyc");
    await setHold({ tenantId: shop.tenant, pluginId: PLUGIN, effect: "release" }, "plugin:justflows.kyc");
    expect((await heldPluginsForSite(shop.siteOne)).size).toBe(0);
    expect((await heldPluginsForSite(shop.siteTwo)).size).toBe(0);
    expect((await heldPluginsForSite(other.site)).has(PLUGIN)).toBe(true);
    /** Revocation: replacing the release with a hold locks both sites again. */
    await setHold({ tenantId: shop.tenant, pluginId: PLUGIN }, "plugin:justflows.kyc");
    expect((await heldPluginsForSite(shop.siteOne)).has(PLUGIN)).toBe(true);
    expect((await heldPluginsForSite(shop.siteTwo)).has(PLUGIN)).toBe(true);
  });

  it("waits for a hold's start time", async () => {
    const later = new Date(Date.now() + 3 * 86_400_000);
    const saved = await setHold({ tenantId: shop.tenant, pluginId: PLUGIN, startsAt: later }, "plugin:justflows.kyc");
    expect(Math.abs(new Date(saved.startsAt!).getTime() - later.getTime())).toBeLessThan(2_000);
    expect((await heldPluginsForSite(shop.siteOne)).size).toBe(0);
    await setHold({ tenantId: shop.tenant, pluginId: PLUGIN, startsAt: new Date(Date.now() - 60_000) }, "plugin:justflows.kyc");
    expect((await heldPluginsForSite(shop.siteOne)).has(PLUGIN)).toBe(true);
  });

  it("refuses to hold the root workspace", async () => {
    await expect(setHold({ tenantId: root.tenant, pluginId: PLUGIN }, "x")).rejects.toThrow(/own workspace/);
  });

  it("clears one row, and a purged workspace's rows, leaving `*` rows", async () => {
    await setHold({ tenantId: EVERY_WORKSPACE, pluginId: PLUGIN }, "x");
    await setHold({ tenantId: shop.tenant, pluginId: PLUGIN, effect: "release" }, "x");
    await setHold({ tenantId: other.tenant, pluginId: PLUGIN, effect: "release" }, "x");
    expect(await clearHold(other.tenant, PLUGIN)).toBe(true);
    expect(await clearHold(other.tenant, PLUGIN)).toBe(false);
    await clearWorkspaceHolds(await getDb(), shop.tenant);
    expect((await listHolds()).map((row) => row.tenantId)).toEqual([EVERY_WORKSPACE]);
  });
});
