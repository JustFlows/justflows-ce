// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_SECRET = "test-secret-that-is-at-least-32-characters-long";
process.env.STATE = "INSTALLED";

let role = "administrator";
let rootRequest = true;
const settings = new Map<string, unknown>();
const prefs = new Map<string, unknown>();

vi.mock("../../../../src/middleware/auth.js", () => ({
  requireRole:
    (...roles: string[]) =>
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (roles.includes(role)) return next();
      res.status(403).json({ error: "forbidden" });
    },
}));
vi.mock("../../../../src/lib/tenancy/access.js", () => ({ isInstallationRootRequest: () => rootRequest }));
vi.mock("../../../../src/lib/runtime/version.js", () => ({ getJustflowsVersion: () => "1.1.0" }));
vi.mock("../../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (_site: string, key: string) => settings.get(key) ?? null,
  setSiteSetting: async (_site: string, key: string, value: unknown) => void settings.set(key, value),
}));
vi.mock("../../../../src/lib/auth/user-preferences.js", () => ({
  getUserPreference: async (user: string, key: string) => prefs.get(`${user}|${key}`) ?? null,
  setUserPreference: async (user: string, key: string, value: unknown) => void prefs.set(`${user}|${key}`, value),
}));

const { default: dashboard } = await import("../../../../src/routes/system/dashboard.js");
const { NEWS_ENABLED_KEY, NEWS_STORE_KEY } = await import("../../../../src/lib/admin/justflows-news.js");

let server: Server;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = { siteId: "root", userId: "u1", role };
    next();
  });
  app.use("/api/dashboard", dashboard);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(() => resolve(null))));

const item = (id: string) => ({ id, kind: "news", title: `Title ${id}`, text: "Text" });
const news = async () => (await (await fetch(`${base}/api/dashboard/news`)).json()) as { enabled: boolean; items: Array<{ id: string }>; total: number };
const allNews = async () => (await (await fetch(`${base}/api/dashboard/news/all`)).json()) as { enabled: boolean; items: Array<{ id: string; dismissed: boolean }> };

beforeEach(() => {
  role = "administrator";
  rootRequest = true;
  settings.clear();
  prefs.clear();
  settings.set(NEWS_STORE_KEY, { items: [item("a"), item("b"), item("c"), item("d")] });
});

describe("news from Justflows on Home", () => {
  it("sends the stored items to the root site's administrators, at most three", async () => {
    const body = await news();
    expect(body.enabled).toBe(true);
    expect(body.items.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
    expect(body.total).toBe(4);
  });

  it("dismisses an item for this administrator, and the next one moves up", async () => {
    const res = await fetch(`${base}/api/dashboard/news/a/dismiss`, { method: "POST" });
    expect(res.status).toBe(200);
    expect((await news()).items.map((entry) => entry.id)).toEqual(["b", "c", "d"]);
    expect(prefs.get("u1|justflows_news_dismissed")).toEqual(["a"]);
    expect((await fetch(`${base}/api/dashboard/news/Bad_Id/dismiss`, { method: "POST" })).status).toBe(400);
  });

  it("sends nothing on subsites, or when the owner turned it off", async () => {
    rootRequest = false;
    expect(await news()).toEqual({ enabled: false, items: [], total: 0 });
    expect(await allNews()).toEqual({ enabled: false, items: [] });
    rootRequest = true;
    settings.set(NEWS_ENABLED_KEY, false);
    expect(await news()).toEqual({ enabled: false, items: [], total: 0 });
    expect(await allNews()).toEqual({ enabled: false, items: [] });
  });

  it("answers only administrators", async () => {
    role = "editor";
    expect((await fetch(`${base}/api/dashboard/news`)).status).toBe(403);
    expect((await fetch(`${base}/api/dashboard/news/all`)).status).toBe(403);
    expect((await fetch(`${base}/api/dashboard/news/a/restore`, { method: "POST" })).status).toBe(403);
  });

  it("lists all news with the dismissed ones marked, and shows one again", async () => {
    await fetch(`${base}/api/dashboard/news/a/dismiss`, { method: "POST" });
    await fetch(`${base}/api/dashboard/news/b/dismiss`, { method: "POST" });
    expect((await allNews()).items.map((entry) => [entry.id, entry.dismissed])).toEqual([
      ["a", true],
      ["b", true],
      ["c", false],
      ["d", false],
    ]);
    expect((await news()).total).toBe(4);

    expect((await fetch(`${base}/api/dashboard/news/a/restore`, { method: "POST" })).status).toBe(200);
    expect(prefs.get("u1|justflows_news_dismissed")).toEqual(["b"]);
    expect((await news()).items.map((entry) => entry.id)).toEqual(["a", "c", "d"]);
    expect((await fetch(`${base}/api/dashboard/news/Bad_Id/restore`, { method: "POST" })).status).toBe(400);
  });

  it("leaves out of All news what is outside its dates or meant for another core version, and keeps what is meant for this one", async () => {
    settings.set(NEWS_STORE_KEY, {
      items: [item("open"), { ...item("ended"), endsAt: "2020-01-01T00:00:00Z" }, { ...item("old-core"), maxVersion: "1.0.9" }, { ...item("this-core"), minVersion: "1.1.0" }],
    });
    expect((await allNews()).items.map((entry) => entry.id)).toEqual(["open", "this-core"]);
    const home = await news();
    expect(home.items.map((entry) => entry.id)).toEqual(["open", "this-core"]);
    expect(home.total).toBe(2);
  });
});
