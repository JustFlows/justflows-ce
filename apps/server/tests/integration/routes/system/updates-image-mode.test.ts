// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  startCoreUpdate: vi.fn(),
  audit: vi.fn(),
  setAutoUpdate: vi.fn(),
}));

vi.mock("../../../../src/middleware/auth.js", () => ({
  requireRole: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(),
  requireInstallationRoot: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
}));
vi.mock("../../../../src/lib/tenancy/access.js", () => ({ isInstallationRootRequest: () => true }));
vi.mock("../../../../src/lib/security/audit-log.js", () => ({ auditFromRequest: mocks.audit }));
vi.mock("../../../../src/lib/updates/core-release-check.js", () => ({
  getAvailableCoreUpdate: async () => ({
    id: "justflows",
    name: "Justflows",
    type: "core",
    currentVersion: "1.0.0",
    availableVersion: "1.1.0",
    notesUrl: null,
    publishedAt: null,
    downloadUrl: "https://example.test/justflows.zip",
    sha256Url: null,
    signatureUrl: null,
    autoUpdatable: true,
  }),
  getLatestCoreReleaseForReinstall: async () => null,
}));
vi.mock("../../../../src/lib/updates/core-updater.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/lib/updates/core-updater.js")>()),
  startCoreUpdate: mocks.startCoreUpdate,
}));
vi.mock("../../../../src/lib/updates/core-auto-update.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/lib/updates/core-auto-update.js")>()),
  isCoreAutoUpdateEnabled: async () => false,
  setCoreAutoUpdateEnabled: mocks.setAutoUpdate,
}));

const { default: updatesRoutes } = await import("../../../../src/routes/system/updates.js");

let server: Server;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = {
      siteId: "site-1",
      userId: "u1",
      role: "administrator",
    };
    next();
  });
  app.use("/api/updates", updatesRoutes);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}/api/updates${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("core updates on an image-managed installation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("JUSTFLOWS_CORE_UPDATES", "image");
    vi.stubEnv("JUSTFLOWS_DISABLE_AUTO_UPDATE", "");
  });

  it("still reports the newer release, with the mode, and no automatic updates", async () => {
    const res = await call("GET", "/");
    expect(res.status).toBe(200);
    expect(res.body.updateAvailable).toBe(true);
    expect(res.body.coreUpdates).toEqual({ mode: "image" });
    expect(res.body.autoUpdate).toMatchObject({ available: false });
  });

  it("refuses the Update button, force reinstall and uploads without starting or auditing an update", async () => {
    for (const body of [{}, { force: true }]) {
      const res = await call("POST", "/remote", body);
      expect(res).toMatchObject({ status: 409, body: { code: "core_updates_managed_by_image" } });
    }
    const form = new FormData();
    form.append("file", new Blob([Buffer.from("zip")]), "justflows.zip");
    const upload = await fetch(`${base}/api/updates/upload`, { method: "POST", body: form });
    expect(upload.status).toBe(409);
    expect(await upload.json()).toMatchObject({ code: "core_updates_managed_by_image" });
    expect(mocks.startCoreUpdate).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("refuses to turn automatic core updates on, but lets them be turned off", async () => {
    const on = await call("PUT", "/settings", { autoUpdate: { enabled: true } });
    expect(on).toMatchObject({ status: 409, body: { code: "core_updates_managed_by_image" } });
    expect(mocks.setAutoUpdate).not.toHaveBeenCalled();
    const off = await call("PUT", "/settings", { autoUpdate: { enabled: false } });
    expect(off.status).toBe(200);
    expect(off.body.coreUpdates).toEqual({ mode: "image" });
  });

  it("keeps in-place updates everywhere else", async () => {
    vi.stubEnv("JUSTFLOWS_CORE_UPDATES", "");
    mocks.startCoreUpdate.mockResolvedValue({ mode: "background", status: { running: true } });
    const res = await call("POST", "/remote", {});
    expect(res.status).toBe(202);
    expect(mocks.startCoreUpdate).toHaveBeenCalledOnce();
    expect((await call("GET", "/")).body.coreUpdates).toEqual({ mode: "app" });
  });
});
