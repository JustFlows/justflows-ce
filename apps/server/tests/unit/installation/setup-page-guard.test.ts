import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/lib/runtime/jf-root.js", () => ({
  envFilePath: () => "/nonexistent/justflows-setup-page-guard/.env",
}));
vi.mock("../../../src/lib/admin/admin-path.js", () => ({
  getAdminPathConfig: async () => ({ path: "/staff" }),
}));

const { blockIfInstalled, setupPageGuard } = await import("../../../src/middleware/install-guard.js");

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.get("/install", setupPageGuard, (_req, res) => {
    res.type("html").send("<html>setup</html>");
  });
  app.use(blockIfInstalled);
  app.get("/api/install", (_req, res) => {
    res.json({ install: true });
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

afterEach(() => {
  delete process.env.STATE;
});

describe("setup page guard", () => {
  it("serves the setup page before install, never cached", async () => {
    delete process.env.STATE;
    const res = await fetch(`${base}/install`, { redirect: "manual" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain("setup");
  });

  it("answers 404 for an installed site's setup page, without revealing the admin path", async () => {
    process.env.STATE = "INSTALLED";
    const res = await fetch(`${base}/install`, { redirect: "manual" });
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.text();
    expect(body).not.toContain("setup");
    expect(body).not.toContain("/staff");
  });

  it("answers 404 for install API routes once installed, without revealing the admin path", async () => {
    process.env.STATE = "INSTALLED";
    for (const url of ["/api/install", "/api/install/anything"]) {
      const res = await fetch(`${base}${url}`, { redirect: "manual" });
      expect(res.status).toBe(404);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.text()).not.toContain("/staff");
    }
  });

  it("lets install API routes through before install", async () => {
    delete process.env.STATE;
    const res = await fetch(`${base}/api/install`, { redirect: "manual" });
    expect(res.status).toBe(200);
  });
});
