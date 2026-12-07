// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireTenancy: vi.fn(),
  setHold: vi.fn(),
  clearHold: vi.fn(),
  listHolds: vi.fn(),
  audits: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../../src/lib/plugins/plugin-tenancy.js", () => ({ requireTenancy: mocks.requireTenancy }));
vi.mock("../../../src/lib/tenancy/plugin-holds.js", () => ({
  setHold: mocks.setHold,
  clearHold: mocks.clearHold,
  listHolds: mocks.listHolds,
  workspacesUsingPlugin: async () => ["ws-a"],
  pluginUsedInWorkspace: async (tenantId: string) => tenantId === "ws-a",
}));
vi.mock("../../../src/lib/security/audit-log.js", () => ({
  auditLog: async (entry: Record<string, unknown>) => {
    mocks.audits.push(entry);
  },
}));

import { createPluginAuditApi, createPluginHoldsApi } from "../../../src/lib/plugins/plugin-holds-api.js";
import { runWithTenant } from "../../../src/lib/tenancy/context.js";

const root = { tenantId: "ws-root", siteId: "root-site", hostname: "root.test", userMode: "isolated" as const, databaseMode: "current" as const, rootSite: true, activePluginIds: null };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.audits = [];
  mocks.requireTenancy.mockResolvedValue(undefined);
});

describe("ctx.holds", () => {
  const holds = createPluginHoldsApi("justflows.review", new Set(["platform:tenancy"]));

  it("runs the platform checks before every call", async () => {
    mocks.requireTenancy.mockRejectedValue(new Error("Plugin \"justflows.review\" can only manage workspaces from the root site."));
    await expect(holds.set({ tenantId: "ws-a", pluginId: "justflows.store" })).rejects.toThrow(/root site/);
    await expect(holds.clear("ws-a", "justflows.store")).rejects.toThrow(/root site/);
    await expect(holds.list()).rejects.toThrow(/root site/);
    await expect(holds.workspacesUsing("justflows.store")).rejects.toThrow(/root site/);
    await expect(holds.usedInWorkspace?.("ws-a", "justflows.store")).rejects.toThrow(/root site/);
    expect(mocks.setHold).not.toHaveBeenCalled();
    expect(mocks.clearHold).not.toHaveBeenCalled();
  });

  it("records who set a hold and audits it", async () => {
    mocks.setHold.mockResolvedValue({ tenantId: "ws-a", pluginId: "justflows.store", effect: "hold", startsAt: null });
    await runWithTenant(root, () => holds.set({ tenantId: "ws-a", pluginId: "justflows.store" }));
    expect(mocks.setHold).toHaveBeenCalledWith({ tenantId: "ws-a", pluginId: "justflows.store" }, "plugin:justflows.review");
    expect(mocks.audits[0]).toMatchObject({ siteId: "root-site", action: "plugin.hold_changed", target: "justflows.store" });
  });
});

describe("ctx.holds.usedInWorkspace", () => {
  it("answers for one workspace after the platform checks", async () => {
    const holds = createPluginHoldsApi("justflows.review", new Set(["platform:tenancy"]));
    expect(await holds.usedInWorkspace?.("ws-a", "justflows.store")).toBe(true);
    expect(await holds.usedInWorkspace?.("ws-b", "justflows.store")).toBe(false);
    expect(mocks.requireTenancy).toHaveBeenCalledTimes(2);
  });
});

describe("ctx.audit", () => {
  const audit = createPluginAuditApi("justflows.review");

  it("writes one plugin event with the plugin id", async () => {
    await runWithTenant(root, () => audit.log({ event: "case.approved", target: "case-1", detail: "Documents match", actorId: "11111111-1111-4111-8111-111111111111" }));
    expect(mocks.audits).toEqual([expect.objectContaining({
      siteId: "root-site",
      action: "plugin.event",
      actorId: "11111111-1111-4111-8111-111111111111",
      target: "case-1",
      detail: "justflows.review:case.approved Documents match",
    })]);
  });

  it("drops malformed events and non-UUID actors", async () => {
    await runWithTenant(root, () => audit.log({ event: "Bad Event!" }));
    await runWithTenant(root, () => audit.log({ event: "case.read", actorId: "not-a-uuid" }));
    await audit.log({ event: "case.read" });
    expect(mocks.audits).toHaveLength(1);
    expect(mocks.audits[0]?.actorId).toBeNull();
  });
});
