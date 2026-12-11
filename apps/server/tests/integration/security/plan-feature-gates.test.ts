// SPDX-License-Identifier: MIT
import express from "express";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_SECRET = "test-secret-that-is-at-least-32-characters-long";

/** Plan features this test turns off for the site. */
const plan = vi.hoisted(() => ({ off: new Set<string>() }));
vi.mock("../../../src/lib/tenancy/quotas.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/tenancy/quotas.js")>()),
  enforceQuota: async (key: string) =>
    plan.off.has(key) ? { status: 403, error: "This feature is not included in your plan.", code: "feature_disabled", meter: key } : null,
}));

vi.mock("../../../src/middleware/auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/middleware/auth.js")>()),
  requireCapability: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
}));

vi.mock("../../../src/lib/auth/api-keys.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/auth/api-keys.js")>()),
  keyCan: async () => true,
}));

const menuWrites: string[] = [];
vi.mock("../../../src/lib/navigation/menus-db.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/navigation/menus-db.js")>()),
  listMenus: async () => [],
  getMenuBySlug: async () => null,
  createMenu: async (_site: string, slug: string, name: string) => {
    menuWrites.push(`create:${slug}`);
    return { id: "m1", site_id: "site-1", slug, name, items: [], design: {}, schemaVersion: 1, draftItems: null, draftDesign: null };
  },
  deleteMenu: async (_site: string, slug: string) => {
    menuWrites.push(`delete:${slug}`);
    return true;
  },
}));

vi.mock("../../../src/lib/cache/cache-revalidate.js", () => ({
  revalidateOnUpdate: async () => ({ revalidated: [], skipped: true }),
}));
vi.mock("../../../src/lib/security/audit-log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/security/audit-log.js")>()),
  auditFromRequest: () => undefined,
}));

const { default: menusRoutes } = await import("../../../src/routes/design/menus.js");
const { default: taxonomyRoutes } = await import("../../../src/routes/manage-api/taxonomy.js");
const { default: systemRoutes } = await import("../../../src/routes/manage-api/system.js");

let server: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = { siteId: "site-1", userId: "user-1", role: "administrator" };
    (req as unknown as { apiKey: unknown }).apiKey = { id: "key-1" };
    (req as unknown as { apiKeyOwner: unknown }).apiKeyOwner = { siteId: "site-1", userId: "user-1", role: "administrator" };
    next();
  });
  app.use("/api/menus", menusRoutes);
  app.use("/api/manage/v1", taxonomyRoutes);
  app.use("/api/manage/v1", systemRoutes);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(() => resolve(null)));
});
beforeEach(() => {
  plan.off.clear();
  menuWrites.length = 0;
});

function send(method: string, path: string, body?: unknown) {
  return fetch(`${base}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe("menus follow the Design plan feature", () => {
  it("refuses menu changes in the admin API when Design is off, but still lists menus", async () => {
    plan.off.add("feature.design");
    const created = await send("POST", "/api/menus", { slug: "footer", name: "Footer" });
    expect(created.status).toBe(403);
    expect(await created.json()).toMatchObject({ code: "feature_disabled" });
    expect((await send("DELETE", "/api/menus/footer")).status).toBe(403);
    expect((await send("PUT", "/api/menus/footer", { items: [] })).status).toBe(403);
    expect(menuWrites).toEqual([]);
    expect((await send("GET", "/api/menus")).status).toBe(200);
  });

  it("allows menu changes when Design is on", async () => {
    expect((await send("POST", "/api/menus", { slug: "footer", name: "Footer" })).status).toBe(200);
    expect(menuWrites).toEqual(["create:footer"]);
  });

  it("refuses menu changes through the management API (and so MCP) when Design is off", async () => {
    plan.off.add("feature.design");
    expect((await send("POST", "/api/manage/v1/menus", { slug: "footer", name: "Footer" })).status).toBe(403);
    expect((await send("PUT", "/api/manage/v1/menus/footer", { items: [] })).status).toBe(403);
    expect((await send("DELETE", "/api/manage/v1/menus/footer")).status).toBe(403);
    expect(menuWrites).toEqual([]);
    plan.off.clear();
    expect((await send("POST", "/api/manage/v1/menus", { slug: "footer", name: "Footer" })).status).toBe(201);
  });
});

describe("static export follows the Tools plan feature", () => {
  it("refuses the management API's static export when Tools is off", async () => {
    plan.off.add("feature.tools");
    for (const [method, path] of [
      ["GET", "/api/manage/v1/static-export"],
      ["POST", "/api/manage/v1/static-export/run"],
      ["POST", "/api/manage/v1/static-export/clear"],
    ] as const) {
      const res = await send(method, path, method === "POST" ? {} : undefined);
      expect(res.status, path).toBe(403);
      expect(await res.json()).toMatchObject({ code: "feature_disabled" });
    }
  });

  it("mounts the admin static export API behind the Tools feature", () => {
    const source = readFileSync(new URL("../../../src/register-routes.ts", import.meta.url), "utf8");
    expect(source).toMatch(/app\.use\("\/api\/static-export", requireInstalled, requireSiteFeature\("feature\.tools"\), staticExportRoutes\)/);
  });
});
