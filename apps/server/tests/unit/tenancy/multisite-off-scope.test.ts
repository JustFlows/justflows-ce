// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Multisite switched off after it was on: the registry still holds the old
 * subsites, but only the installation's main site is reachable. These are the
 * paths that read the registry directly instead of going through a request.
 */
const m = vi.hoisted(() => ({
  sites: [
    { id: "root", name: "Main", hostname: "main.example.test", site_id: "root", status: "active", verified: true, kind: "custom", tenant_id: "ws", database_choice: "inherit" },
    { id: "left-over", name: "Old shop", hostname: "shop.example.test", site_id: "left-over", status: "active", verified: true, kind: "custom", tenant_id: "ws", database_choice: "inherit" },
  ],
}));
vi.mock("../../../src/lib/database/db.js", () => {
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes("ORDER BY created_at ASC, id ASC LIMIT 1")) return [{ id: "root" }];
    if (sql.includes("FROM site_domains d JOIN sites")) return m.sites.filter((row) => row.hostname === params[0]);
    if (sql.includes("WHERE s.id = ?")) return m.sites.filter((row) => row.id === params[1]);
    return m.sites;
  };
  return { getControlDb: async () => ({ query }), getDb: async () => ({ query }), runWithDatabase: async (_db: unknown, fn: () => unknown) => fn() };
});
vi.mock("../../../src/lib/tenancy/context.js", async (original) => ({
  ...(await original<object>()),
  getTenantContext: () => ({ tenantId: "ws", siteId: "root", rootSite: true, hostname: "main.example.test", userMode: "isolated", databaseMode: "current" }),
}));

const { tlsAllowed } = await import("../../../src/lib/domains/custom-domains.js");
const { createPluginNetworkApi } = await import("../../../src/lib/plugins/plugin-network.js");
const { createPluginTenancyApi } = await import("../../../src/lib/plugins/plugin-tenancy.js");

beforeEach(() => {
  delete process.env.JF_MULTISITE;
});
afterEach(() => {
  delete process.env.JF_MULTISITE;
});

describe("with multisite off", () => {
  it("approves certificates for the main site's domains only", async () => {
    expect(await tlsAllowed("main.example.test")).toBe(true);
    expect(await tlsAllowed("shop.example.test")).toBe(false);
    process.env.JF_MULTISITE = "true";
    expect(await tlsAllowed("shop.example.test")).toBe(true);
  });

  it("lists and opens only the main site for plugins", async () => {
    const network = createPluginNetworkApi("acme.market");
    expect((await network.sites!()).map((site) => site.id)).toEqual(["root"]);
    expect(await network.site!("left-over")).toBeNull();
    expect((await network.site!())?.id).toBe("root");
    process.env.JF_MULTISITE = "true";
    expect((await network.sites!()).map((site) => site.id)).toEqual(["root", "left-over"]);
  });

  it("gives a site no siblings", async () => {
    const tenancy = createPluginTenancyApi("acme.market", new Set(["platform:tenancy"]) as never);
    expect((await tenancy.siblingSites!()).map((site) => site.id)).toEqual(["root"]);
    process.env.JF_MULTISITE = "true";
    expect((await tenancy.siblingSites!()).map((site) => site.id)).toEqual(["root", "left-over"]);
  });
});
