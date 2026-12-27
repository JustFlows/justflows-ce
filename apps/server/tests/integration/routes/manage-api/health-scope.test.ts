// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTenant } from "../../../../src/lib/tenancy/context.js";

/** The health report names database hosts and unset settings: a key needs `site:admin` for it, like diagnostics. */
const state = vi.hoisted(() => ({ caps: new Set<string>(), health: vi.fn(async () => ({ ok: true })) }));
vi.mock("../../../../src/lib/database/db.js", () => ({ getDb: vi.fn(), getControlDb: vi.fn() }));
vi.mock("../../../../src/lib/auth/api-keys.js", () => ({ keyCan: async (_key: unknown, _owner: unknown, capability: string) => state.caps.has(capability) }));
vi.mock("../../../../src/lib/runtime/health-checks.js", () => ({ runHealthChecks: state.health }));

const { default: system } = await import("../../../../src/routes/manage-api/system.js");
let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use((req, _res, next) => {
    req.apiKeyOwner = { siteId: "root", userId: "owner", role: "administrator" };
    req.apiKey = {} as NonNullable<typeof req.apiKey>;
    runWithTenant({ siteId: "root", tenantId: "t1", hostname: "root.test", userMode: "isolated", databaseMode: "current", rootSite: true, activePluginIds: new Set() }, next);
  });
  app.use(system);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  state.caps = new Set();
  state.health.mockClear();
});

describe("GET /health on the management API", () => {
  it("refuses a main-site key without site:admin", async () => {
    state.caps = new Set(["content:read"]);
    expect((await fetch(`${base}/health`)).status).toBe(403);
    expect(state.health).not.toHaveBeenCalled();
  });

  it("answers a key that holds site:admin", async () => {
    state.caps = new Set(["site:admin"]);
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});
