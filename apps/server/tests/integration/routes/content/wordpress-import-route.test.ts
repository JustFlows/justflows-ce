// SPDX-License-Identifier: MIT
import express from "express";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_SECRET = "test-secret-that-is-at-least-32-characters-long";

let role = "administrator";
vi.mock("../../../../src/middleware/auth.js", () => ({
  requireRole:
    (...roles: string[]) =>
    (_req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (roles.includes(role)) return next();
      res.status(403).json({ error: "forbidden" });
    },
}));

const runWordPressImport = vi.fn();
vi.mock("../../../../src/lib/import/wordpress/importer.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/lib/import/wordpress/importer.js")>()),
  runWordPressImport: (...args: unknown[]) => runWordPressImport(...args),
}));
const createImportStore = vi.fn(() => ({}));
vi.mock("../../../../src/lib/import/wordpress/store.js", () => ({
  createImportStore: (...args: unknown[]) => createImportStore(...(args as [])),
}));

const { default: importRoutes } = await import("../../../../src/routes/content/import.js");
const fixture = readFileSync(new URL("../../../fixtures/wordpress/sample-export.xml", import.meta.url));

let server: Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = { siteId: "site-1", userId: "user-1", role };
    next();
  });
  app.use("/api/import", importRoutes);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(() => resolve(null))));

beforeEach(() => {
  role = "administrator";
  runWordPressImport.mockReset();
  runWordPressImport.mockResolvedValue({
    dryRun: false,
    found: { posts: 3, pages: 1, attachments: 1, categories: 2, tags: 2, skipped: 2 },
    created: { posts: 3, pages: 1, media: 2, categories: 2, tags: 2, redirects: 0 },
    alreadyImported: 1,
  });
});

function upload(body: Buffer | string, name: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("file", new Blob([typeof body === "string" ? body : new Uint8Array(body)]), name);
  return fetch(`${base}/api/import/wordpress`, { method: "POST", body: form });
}

describe("POST /api/import/wordpress", () => {
  it("imports as drafts with media and without redirects by default", async () => {
    const res = await upload(fixture, "export.xml");
    expect(res.status).toBe(200);
    expect(runWordPressImport.mock.calls[0]![1]).toEqual({ dryRun: false, keepStatus: false, importMedia: true, createRedirects: false });
    expect(createImportStore).toHaveBeenCalledWith({ siteId: "site-1", userId: "user-1", role: "administrator" });
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, imported: { posts: 3, pages: 1, skipped: 3 }, created: { media: 2 } });
  });

  it("reads the option fields", async () => {
    await upload(fixture, "EXPORT.XML", { dryRun: "true", keepStatus: "1", importMedia: "off", createRedirects: "on" });
    expect(runWordPressImport.mock.calls[0]![1]).toEqual({ dryRun: true, keepStatus: true, importMedia: false, createRedirects: true });
    const parsed = runWordPressImport.mock.calls[0]![3] as { items: unknown[] };
    expect(parsed.items).toHaveLength(7);
  });

  it("refuses a missing file, a non-.xml file and a file that is not a WordPress export", async () => {
    const empty = await fetch(`${base}/api/import/wordpress`, { method: "POST", body: new FormData() });
    expect(empty.status).toBe(400);
    expect((await upload(fixture, "export.zip")).status).toBe(400);
    const notWxr = await upload("<html><body>nope</body></html>", "page.xml");
    expect(notWxr.status).toBe(422);
    expect(((await notWxr.json()) as { error: string }).error).toMatch(/WordPress WXR export/);
    expect(runWordPressImport).not.toHaveBeenCalled();
  });

  it("is for administrators only", async () => {
    role = "editor";
    expect((await upload(fixture, "export.xml")).status).toBe(403);
    expect(runWordPressImport).not.toHaveBeenCalled();
  });
});
