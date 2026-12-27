// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Migrations and the health report belong to the installation, so another
 * site's administrator (a workspace owner from public signup, say) gets 403.
 */
const mocks = vi.hoisted(() => ({
  root: true,
  migrate: vi.fn(async () => ({ applied: [], skipped: [] })),
  health: vi.fn(async () => ({ ok: true, database: "reachable" })),
}));

vi.mock("../../../../src/middleware/auth.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/middleware/auth.js")>()),
  requireRole: () => (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    (req as unknown as { session: unknown }).session = { userId: "u1", siteId: mocks.root ? "root" : "subsite", role: "administrator" };
    next();
  },
}));
vi.mock("../../../../src/lib/tenancy/access.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/lib/tenancy/access.js")>()),
  isInstallationRootRequest: () => mocks.root,
}));
vi.mock("../../../../src/lib/database/run-migrations.js", () => ({ runAllMigrations: mocks.migrate }));
vi.mock("../../../../src/lib/runtime/health-checks.js", () => ({ runHealthChecks: mocks.health }));
vi.mock("../../../../src/lib/database/db.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/lib/database/db.js")>()),
  getDb: async () => ({ query: async () => [], run: async () => undefined }),
}));

const { dbRouter } = await import("../../../../src/routes/system/updates.js");
const { healthRouter } = await import("../../../../src/routes/public/public-api.js");

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/db", dbRouter);
  app.use("/api/health", healthRouter);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  mocks.root = true;
  mocks.migrate.mockClear();
  mocks.health.mockClear();
});

describe("main-site-only system routes", () => {
  it("refuses another site's administrator", async () => {
    mocks.root = false;
    expect((await fetch(`${base}/api/db/migrate`, { method: "POST" })).status).toBe(403);
    expect((await fetch(`${base}/api/health`)).status).toBe(403);
    expect(mocks.migrate).not.toHaveBeenCalled();
    expect(mocks.health).not.toHaveBeenCalled();
  });

  it("still serves the main site's administrator", async () => {
    expect((await fetch(`${base}/api/db/migrate`, { method: "POST" })).status).toBe(200);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });
});
