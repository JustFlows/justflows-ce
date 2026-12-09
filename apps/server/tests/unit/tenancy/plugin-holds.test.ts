// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  multisite: true,
  rows: [] as Array<Record<string, unknown>>,
  tenants: new Set<string>(["ws-a", "ws-b", "ws-root"]),
  sites: new Map<string, string>([["site-a1", "ws-a"], ["site-a2", "ws-a"], ["site-b", "ws-b"], ["root-site", "ws-root"]]),
  runs: [] as Array<{ sql: string; params: unknown[] }>,
  /** Active plugins per site, as each site's own `plugins` table holds them. */
  activeBySite: new Map<string, string[]>([["site-a2", ["justflows.store"]], ["site-b", ["justflows.other"]]]),
}));

interface FakeDb {
  query(sql: string, params?: unknown[]): Promise<unknown[]>;
  run(sql: string, params?: unknown[]): Promise<void>;
  execute(sql: string, params?: unknown[]): Promise<number>;
  transaction<T>(fn: (tx: FakeDb) => Promise<T>): Promise<T>;
}

/** A tiny control database that answers the queries plugin-holds makes. */
const db: FakeDb = {
  async query(sql: string, params: unknown[] = []) {
    if (sql.includes("FROM workspace_plugin_holds WHERE tenant_id IN")) {
      return state.rows.filter((row) => params.includes(row.tenant_id));
    }
    if (sql.includes("FROM workspace_plugin_holds")) {
      return state.rows.filter((row) => (!sql.includes("tenant_id = ?") || row.tenant_id === params[0])
        && (!sql.includes("plugin_id = ?") || row.plugin_id === params[sql.includes("tenant_id = ?") ? 1 : 0]));
    }
    if (sql.includes("SELECT tenant_id FROM sites WHERE id = ?")) {
      const tenant = state.sites.get(String(params[0]));
      return tenant ? [{ tenant_id: tenant }] : [];
    }
    if (sql.includes("SELECT id FROM tenants WHERE id = ?")) {
      return state.tenants.has(String(params[0])) ? [{ id: params[0] }] : [];
    }
    if (sql.includes("SELECT DISTINCT tenant_id FROM sites")) {
      return [...new Set(params.map((id) => state.sites.get(String(id))).filter(Boolean))].map((tenant_id) => ({ tenant_id }));
    }
    return [];
  },
  async run(sql: string, params: unknown[] = []) {
    state.runs.push({ sql, params });
    if (sql.startsWith("DELETE FROM workspace_plugin_holds WHERE tenant_id = ? AND plugin_id = ?")) {
      state.rows = state.rows.filter((row) => !(row.tenant_id === params[0] && row.plugin_id === params[1]));
    }
    if (sql.includes("INSERT INTO workspace_plugin_holds")) {
      const [tenant_id, plugin_id, effect, starts_at, reason, action_path, set_by, created_at, updated_at] = params;
      state.rows.push({ tenant_id, plugin_id, effect, starts_at, reason, action_path, set_by, created_at, updated_at });
    }
  },
  async execute(sql: string, params: unknown[] = []) {
    const before = state.rows.length;
    if (sql.startsWith("DELETE FROM workspace_plugin_holds")) {
      state.rows = state.rows.filter((row) => !(row.tenant_id === params[0] && row.plugin_id === params[1]));
    }
    return before - state.rows.length;
  },
  async transaction<T>(fn: (tx: FakeDb) => Promise<T>) {
    return fn(db);
  },
};

vi.mock("../../../src/lib/database/db.js", () => ({
  getControlDb: async () => db,
  getDb: async () => ({
    query: async (_sql: string, params: unknown[] = []) =>
      (state.activeBySite.get(String(params[0])) ?? []).includes(String(params[1])) ? [{ plugin_id: params[1] }] : [],
  }),
}));
vi.mock("../../../src/lib/tenancy/connections.js", () => ({
  eachActiveSite: async (fn: (siteId: string) => Promise<void>, options: { tenantId?: string } = {}) => {
    for (const [siteId, tenantId] of state.sites) {
      if (options.tenantId && tenantId !== options.tenantId) continue;
      await fn(siteId);
    }
  },
}));
vi.mock("../../../src/lib/tenancy/multisite.js", () => ({ multisiteEnabled: () => state.multisite }));
vi.mock("../../../src/lib/tenancy/registry.js", () => ({
  installationRootSiteId: async () => "root-site",
  loadHostRecords: async () => ({
    siteCount: 4,
    records: [...state.sites].map(([siteId, tenantId]) => ({ siteId, tenantId, rootSite: siteId === "root-site" })),
  }),
}));
vi.mock("../../../src/lib/plugins/plugin-multisite.js", () => ({
  activePluginsOnOtherSites: async () => new Map([["site-a2", ["justflows.store"]], ["site-b", ["justflows.other"]]]),
}));

import {
  EVERY_WORKSPACE,
  clearHold,
  clearWorkspaceHolds,
  heldPluginsForSite,
  heldPluginsForWorkspace,
  heldResponseBody,
  pluginHoldForSite,
  resolveHolds,
  safeActionPath,
  setHold,
  pluginUsedInWorkspace,
  workspacesUsingPlugin,
} from "../../../src/lib/tenancy/plugin-holds.js";

const row = (tenantId: string, pluginId: string, effect: "hold" | "release" = "hold", startsAt: string | null = null) => ({
  tenantId,
  pluginId,
  effect,
  startsAt,
  reason: null,
  actionPath: null,
});

beforeEach(() => {
  state.multisite = true;
  state.rows = [];
  state.runs = [];
});

describe("resolveHolds", () => {
  const now = new Date("2026-12-06T12:00:00Z");

  it("holds every workspace with one `*` row", () => {
    expect([...resolveHolds([row("*", "justflows.store")], "ws-a", now).keys()]).toEqual(["justflows.store"]);
    expect([...resolveHolds([row("*", "justflows.store")], "ws-b", now).keys()]).toEqual(["justflows.store"]);
  });

  it("lets a release for one workspace win over the `*` hold", () => {
    const rows = [row("*", "justflows.store"), row("ws-a", "justflows.store", "release")];
    expect(resolveHolds(rows, "ws-a", now).size).toBe(0);
    expect(resolveHolds(rows, "ws-b", now).has("justflows.store")).toBe(true);
  });

  it("holds one workspace without touching another", () => {
    const rows = [row("ws-a", "justflows.store")];
    expect(resolveHolds(rows, "ws-a", now).has("justflows.store")).toBe(true);
    expect(resolveHolds(rows, "ws-b", now).size).toBe(0);
  });

  it("is not in effect before its start time (the grace period)", () => {
    const rows = [row("ws-a", "justflows.store", "hold", "2026-12-10T00:00:00.000Z")];
    expect(resolveHolds(rows, "ws-a", now).size).toBe(0);
    expect(resolveHolds(rows, "ws-a", new Date("2026-12-11T00:00:00Z")).has("justflows.store")).toBe(true);
  });

  it("lets a workspace's own delayed hold postpone the `*` hold there", () => {
    const rows = [row("*", "justflows.store"), row("ws-a", "justflows.store", "hold", "2026-12-10T00:00:00.000Z")];
    expect(resolveHolds(rows, "ws-a", now).size).toBe(0);
    expect(resolveHolds(rows, "ws-b", now).size).toBe(1);
  });
});

describe("safeActionPath", () => {
  it("accepts a path on the same site", () => {
    expect(safeActionPath("/admin/plugins/justflows.kyc")).toBe("/admin/plugins/justflows.kyc");
    expect(safeActionPath("/admin/plugins/justflows.kyc/verify?from=shop")).toBe("/admin/plugins/justflows.kyc/verify?from=shop");
    expect(safeActionPath(null)).toBeNull();
    expect(safeActionPath("")).toBeNull();
  });

  it("refuses anything that could leave the site or climb out of a path", () => {
    for (const bad of ["https://evil.example", "//evil.example/x", "/\\evil", "admin/plugins", "/admin/../x", "/a b", `/${"a".repeat(300)}`]) {
      expect(() => safeActionPath(bad), bad).toThrow();
    }
  });
});

describe("holds in effect for a site", () => {
  it("apply to every site of the workspace", async () => {
    state.rows = [{ tenant_id: "ws-a", plugin_id: "justflows.store", effect: "hold", starts_at: null, reason: "Verify first", action_path: "/admin/plugins/justflows.kyc", set_by: "plugin:justflows.kyc", created_at: null, updated_at: null }];
    expect((await heldPluginsForSite("site-a1")).has("justflows.store")).toBe(true);
    expect((await heldPluginsForSite("site-a2")).has("justflows.store")).toBe(true);
    expect((await heldPluginsForSite("site-b")).size).toBe(0);
    expect(await pluginHoldForSite("site-a1", "justflows.store")).toEqual({
      pluginId: "justflows.store",
      reason: "Verify first",
      actionPath: "/admin/plugins/justflows.kyc",
    });
  });

  it("never apply to the platform's own workspace", async () => {
    state.rows = [{ tenant_id: "*", plugin_id: "justflows.store", effect: "hold", starts_at: null, reason: null, action_path: null, set_by: "x", created_at: null, updated_at: null }];
    expect((await heldPluginsForSite("root-site")).size).toBe(0);
    expect((await heldPluginsForSite("site-b")).size).toBe(1);
  });

  it("do nothing with multisite off (self-hosted)", async () => {
    state.multisite = false;
    state.rows = [{ tenant_id: "*", plugin_id: "justflows.store", effect: "hold", starts_at: null, reason: null, action_path: null, set_by: "x", created_at: null, updated_at: null }];
    expect((await heldPluginsForSite("site-a1")).size).toBe(0);
    expect((await heldPluginsForWorkspace("ws-a")).size).toBe(0);
  });

  it("answer with code plugin_held and where to go", () => {
    expect(heldResponseBody({ pluginId: "justflows.store", reason: null, actionPath: "/admin/x" })).toMatchObject({
      code: "plugin_held",
      pluginId: "justflows.store",
      actionPath: "/admin/x",
    });
  });
});

describe("writing holds", () => {
  it("writes, replaces, and clears a row", async () => {
    await setHold({ tenantId: EVERY_WORKSPACE, pluginId: "justflows.store", reason: "Verify\nyour\u0000 account", actionPath: "/admin/plugins/justflows.kyc" }, "plugin:justflows.kyc");
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({ tenant_id: "*", effect: "hold", reason: "Verify your account", set_by: "plugin:justflows.kyc" });
    await setHold({ tenantId: "ws-a", pluginId: "justflows.store", effect: "release" }, "plugin:justflows.kyc");
    await setHold({ tenantId: "ws-a", pluginId: "justflows.store", effect: "release" }, "plugin:justflows.kyc");
    expect(state.rows).toHaveLength(2);
    expect((await heldPluginsForSite("site-a1")).size).toBe(0);
    expect(await clearHold("ws-a", "justflows.store")).toBe(true);
    expect((await heldPluginsForSite("site-a1")).size).toBe(1);
  });

  it("refuses the root workspace, unknown workspaces, bad ids, and an every-workspace release", async () => {
    await expect(setHold({ tenantId: "ws-root", pluginId: "justflows.store" }, "x")).rejects.toThrow(/own workspace/);
    await expect(setHold({ tenantId: "ws-missing", pluginId: "justflows.store" }, "x")).rejects.toThrow(/not found/);
    await expect(setHold({ tenantId: "ws-a", pluginId: "Not An Id" }, "x")).rejects.toThrow(/plugin id/);
    await expect(setHold({ tenantId: "*", pluginId: "justflows.store", effect: "release" }, "x")).rejects.toThrow(/one workspace/);
    await expect(setHold({ tenantId: "ws-a", pluginId: "justflows.store", actionPath: "https://evil.example" }, "x")).rejects.toThrow(/same site/);
    expect(state.rows).toHaveLength(0);
  });

  it("drops a purged workspace's rows and keeps `*` rows", async () => {
    await clearWorkspaceHolds(db, "ws-a");
    expect(state.runs.at(-1)).toEqual({ sql: "DELETE FROM workspace_plugin_holds WHERE tenant_id = ?", params: ["ws-a"] });
  });
});

describe("workspacesUsingPlugin", () => {
  it("lists the workspaces where the plugin is active on a site", async () => {
    expect(await workspacesUsingPlugin("justflows.store")).toEqual(["ws-a"]);
    expect(await workspacesUsingPlugin("justflows.nothing")).toEqual([]);
  });
});

describe("pluginUsedInWorkspace", () => {
  it("is true only when a site of that workspace has the plugin active", async () => {
    expect(await pluginUsedInWorkspace("ws-a", "justflows.store")).toBe(true);
    expect(await pluginUsedInWorkspace("ws-b", "justflows.store")).toBe(false);
    expect(await pluginUsedInWorkspace("ws-b", "justflows.other")).toBe(true);
  });

  it("refuses ids that are not valid", async () => {
    await expect(pluginUsedInWorkspace("ws a", "justflows.store")).rejects.toThrow(/workspace id/);
    await expect(pluginUsedInWorkspace("ws-a", "Not A Plugin")).rejects.toThrow(/plugin id/);
  });
});
