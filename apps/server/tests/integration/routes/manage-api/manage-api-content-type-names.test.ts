// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const updateContentType = vi.fn(async (_siteId: string, slug: string, patch: Record<string, unknown>) => ({ slug, ...patch }));

vi.mock("../../../../src/lib/auth/api-keys.js", () => ({ keyCan: async () => true }));
vi.mock("../../../../src/lib/content/content-types-db.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  updateContentType,
}));
vi.mock("../../../../src/lib/security/audit-log.js", () => ({ auditLog: vi.fn() }));

const { default: router } = await import("../../../../src/routes/manage-api/taxonomy.js");

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.apiKey = { id: "key-1", scope: {}, capabilities: [] } as never;
    req.apiKeyOwner = { userId: "u1", siteId: "s1", role: "administrator" };
    req.session = { userId: "u1", siteId: "s1", role: "api-key", email: "", iat: 0 };
    next();
  });
  app.use("/api/manage/v1", router);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/manage/v1`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const patch = (body: unknown) =>
  fetch(`${base}/content-types/artikel`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("content type names per language over the management API", () => {
  it("passes names per language on to the update", async () => {
    const res = await patch({ localeLabels: { en: { label: "Article", pluralLabel: "Articles" }, de: null } });
    expect(res.status).toBe(200);
    expect(updateContentType).toHaveBeenCalledWith("s1", "artikel", { localeLabels: { en: { label: "Article", pluralLabel: "Articles" }, de: null } });
  });

  it("answers 400, not 500, for names that are not { label, pluralLabel }", async () => {
    updateContentType.mockClear();
    expect((await patch({ localeLabels: "Article" })).status).toBe(400);
    expect((await patch({ localeLabels: { en: { label: "x", extra: true } } })).status).toBe(400);
    expect(updateContentType).not.toHaveBeenCalled();
  });
});
