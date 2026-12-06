// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.APP_SECRET = "test-secret-that-is-at-least-32-characters-long";
process.env.STATE = "INSTALLED";

let role = "administrator";
let userId = "u1";
const pluginSteps = Array.from({ length: 9 }, (_, i) => ({ pluginId: `acme.p${i}`, id: "step", label: "Step", href: "/admin/x", statusUrl: `/ext/acme.p${i}/s` }));
const theme = { theme_id: "acme.zine", manifest: { setupSteps: [{ id: "menu", label: "Set up your menu", path: "menus" }] } };
const settings = new Map<string, unknown>();

vi.mock("../../../../src/middleware/auth.js", () => ({
  requireRole:
    (...roles: string[]) =>
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (roles.includes(role)) return next();
      res.status(403).json({ error: "forbidden" });
    },
}));
vi.mock("../../../../src/lib/admin/dashboard-setup.js", () => ({ loadSetupSteps: async () => [{ id: "page", done: false, href: "/admin/content/new?type=page" }] }));
vi.mock("../../../../src/lib/admin/app-panels.js", () => ({ listFromActiveManifests: async () => pluginSteps }));
vi.mock("../../../../src/lib/admin/admin-menu.js", () => ({ setupStepsFromManifest: () => [] }));
vi.mock("../../../../src/lib/themes/themes-db.js", () => ({ getActiveTheme: async () => theme }));
vi.mock("../../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (_site: string, key: string) => settings.get(key) ?? null,
  setSiteSetting: async (_site: string, key: string, value: unknown) => void settings.set(key, value),
}));

const { default: dashboard, MAX_PLUGIN_SETUP_STEPS } = await import("../../../../src/routes/system/dashboard.js");

let server: Server;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = { siteId: "site-1", userId, role };
    next();
  });
  app.use("/api/dashboard", dashboard);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(() => resolve(null))));

describe("Home setup route", () => {
  it(`sends at most ${MAX_PLUGIN_SETUP_STEPS} plugin steps however many plugins add them`, async () => {
    const body = (await (await fetch(`${base}/api/dashboard/setup`)).json()) as { pluginSteps: unknown[]; themeSteps: Array<{ id: string; href: string; done: boolean }> };
    expect(pluginSteps.length).toBeGreaterThan(MAX_PLUGIN_SETUP_STEPS);
    expect(body.pluginSteps).toHaveLength(MAX_PLUGIN_SETUP_STEPS);
    expect(body.themeSteps).toEqual([expect.objectContaining({ id: "menu", href: "/admin/menus", done: false })]);
  });

  it("marks a theme step done for the site, and refuses unknown steps and bad bodies", async () => {
    const put = (id: string, body: unknown) =>
      fetch(`${base}/api/dashboard/setup/theme-steps/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const ok = await put("menu", { done: true });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { themeSteps: Array<{ done: boolean }> }).themeSteps[0]!.done).toBe(true);
    expect((await put("invented", { done: true })).status).toBe(404);
    expect((await put("menu", { done: "yes" })).status).toBe(400);
    expect((await put("Bad_Id", { done: true })).status).toBe(400);
  });

  it("answers only administrators", async () => {
    role = "editor";
    try {
      expect((await fetch(`${base}/api/dashboard/setup`)).status).toBe(403);
    } finally {
      role = "administrator";
    }
  });

  it("limits each administrator separately, not the shared loopback address", async () => {
    userId = "busy";
    try {
      let last = 200;
      for (let i = 0; i < 61 && last !== 429; i++) last = (await fetch(`${base}/api/dashboard/setup`)).status;
      expect(last).toBe(429);
      userId = "other";
      expect((await fetch(`${base}/api/dashboard/setup`)).status).toBe(200);
    } finally {
      userId = "u1";
    }
  });
});
