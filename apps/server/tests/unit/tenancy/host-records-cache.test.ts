// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  domains: [] as Array<Record<string, unknown>>,
  fail: false,
  held: false,
  reads: 0,
}));

const client = vi.hoisted(() => ({
  query: async (sql: string) => {
    if (state.fail) throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
    if (sql.includes("COUNT")) return [{ count: state.domains.length }];
    if (sql.includes("LIMIT 1")) return [{ id: "root" }];
    state.reads += 1;
    return state.domains;
  },
}));

vi.mock("../../../src/lib/database/db.js", () => ({
  getControlDb: async () => client,
  controlDatabaseHeld: () => state.held,
}));

import { notifyTableWrite } from "../../../src/lib/database/table-writes.js";
import { invalidateHostRecords, resolveHost } from "../../../src/lib/tenancy/registry.js";

const row = (hostname: string, siteId: string, siteStatus = "active") => ({
  hostname, site_id: siteId, tenant_id: `t-${siteId}`, site_status: siteStatus, tenant_status: "active",
  user_mode: "isolated", database_mode: "current", database_choice: "current",
});

let multisite: string | undefined;

beforeEach(() => {
  multisite = process.env.JF_MULTISITE;
  process.env.JF_MULTISITE = "true";
  state.domains = [row("root.example.com", "root"), row("a.example.com", "a")];
  state.fail = false;
  state.held = false;
  state.reads = 0;
  invalidateHostRecords();
});

afterEach(() => {
  vi.useRealTimers();
  if (multisite === undefined) delete process.env.JF_MULTISITE;
  else process.env.JF_MULTISITE = multisite;
});

describe("cached host routing", () => {
  it("reads the domain table once for many requests", async () => {
    for (let i = 0; i < 5; i += 1) {
      await expect(resolveHost("a.example.com")).resolves.toMatchObject({ kind: "ready", record: { siteId: "a" } });
    }
    expect(state.reads).toBe(1);
  });

  it("routes a suspension at once after the write", async () => {
    await resolveHost("a.example.com");
    state.domains = [row("root.example.com", "root"), row("a.example.com", "a", "suspended")];
    notifyTableWrite(["UPDATE sites SET status = 'suspended' WHERE id = ?"]);
    await expect(resolveHost("a.example.com")).resolves.toMatchObject({ kind: "suspended" });
  });

  it("rereads for an unknown hostname once the snapshot is a second old", async () => {
    vi.useFakeTimers();
    await resolveHost("a.example.com");
    state.domains = [...state.domains, row("new.example.com", "new")];
    await expect(resolveHost("new.example.com")).resolves.toEqual({ kind: "unknown" });
    vi.advanceTimersByTime(1_500);
    await expect(resolveHost("new.example.com")).resolves.toMatchObject({ kind: "ready", record: { siteId: "new" } });
  });

  it("never caches a failed read", async () => {
    state.fail = true;
    await expect(resolveHost("a.example.com")).resolves.toEqual({ kind: "unavailable" });
    state.fail = false;
    await expect(resolveHost("a.example.com")).resolves.toMatchObject({ kind: "ready" });
  });

  it("reads fresh rows inside a held control transaction", async () => {
    await resolveHost("a.example.com");
    state.held = true;
    await resolveHost("a.example.com");
    await resolveHost("a.example.com");
    expect(state.reads).toBe(3);
  });

  it("hands out records nobody can change", async () => {
    const decision = await resolveHost("a.example.com");
    if (decision.kind !== "ready") throw new Error("expected ready");
    expect(() => { (decision.record as { siteId: string }).siteId = "root"; }).toThrow();
  });
});
