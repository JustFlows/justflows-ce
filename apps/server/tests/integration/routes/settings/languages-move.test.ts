// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let role: string | null = "administrator";
const move = vi.fn();
const dispatchAction = vi.fn();
const revalidate = vi.fn();
const audit = vi.fn();

vi.mock("../../../../src/lib/auth/auth-session.js", () => ({
  resolveSession: async () => (role ? { siteId: "s1", userId: "u1", role } : null),
}));
vi.mock("../../../../src/lib/auth/session.js", async (original) => ({
  ...(await original<typeof import("../../../../src/lib/auth/session.js")>()),
  syncCsrfCookie: vi.fn(),
}));
vi.mock("../../../../src/lib/i18n/language-move.js", async (original) => ({
  ...(await original<typeof import("../../../../src/lib/i18n/language-move.js")>()),
  moveLanguageContent: (...args: unknown[]) => move(...args),
}));
vi.mock("../../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({ dispatchAction: (...args: unknown[]) => dispatchAction(...args) }),
}));
vi.mock("../../../../src/lib/cache/cache-revalidate.js", () => ({
  revalidateOnUpdate: (...args: unknown[]) => revalidate(...args),
}));
vi.mock("../../../../src/lib/security/audit-log.js", () => ({
  auditLog: (...args: unknown[]) => audit(...args),
}));

const { default: router } = await import("../../../../src/routes/settings/languages.js");
const { LanguageMoveError } = await import("../../../../src/lib/i18n/language-move.js");

let server: Server, endpoint: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/languages", router);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/languages/move`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  role = "administrator";
  vi.clearAllMocks();
});

const result = (dryRun: boolean, sourceRemoved = false) => ({
  from: "en",
  to: "en-US",
  dryRun,
  moved: { content: 3, revisions: 5, emailTemplates: 0, headerOverrides: 1, widgetOverrides: 0, menus: 0, accessScopes: 0, contentTypeNames: 0 },
  conflicts: [],
  conflictCount: 0,
  sourceRemoved,
});

const post = (body: unknown) =>
  fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("POST /api/languages/move", () => {
  it.each([null, "subscriber", "editor"])("is administrator-only (%s)", async (value) => {
    role = value;
    const res = await post({ from: "en", to: "en-US" });
    expect([401, 403]).toContain(res.status);
    expect(move).not.toHaveBeenCalled();
  });

  it("rejects a malformed body", async () => {
    const res = await post({ from: "en" });
    expect(res.status).toBe(400);
    expect(move).not.toHaveBeenCalled();
  });

  it("answers a dry run without side effects", async () => {
    move.mockResolvedValue(result(true));
    const res = await post({ from: "en", to: "en-US", dryRun: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ dryRun: true, moved: { content: 3 } });
    expect(move).toHaveBeenCalledWith("s1", { from: "en", to: "en-US", dryRun: true, removeSource: false });
    expect(dispatchAction).not.toHaveBeenCalled();
    expect(revalidate).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("clears caches, audits and tells plugins after a real move", async () => {
    move.mockResolvedValue(result(false, true));
    const res = await post({ from: "en", to: "en-US", removeSource: true });
    expect(res.status).toBe(200);
    expect(revalidate).toHaveBeenCalledWith("manual", { siteId: "s1" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "content.language_moved", target: "en->en-US" }));
    expect(dispatchAction).toHaveBeenCalledWith(
      "language.contentMoved",
      { siteId: "s1", from: "en", to: "en-US", sourceRemoved: true },
      expect.objectContaining({ siteId: "s1", source: "http" }),
    );
  });

  it("still answers 200 when a plugin listener throws, because the move has committed", async () => {
    move.mockResolvedValue(result(false));
    dispatchAction.mockRejectedValueOnce(new Error("plugin broke"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post({ from: "en", to: "en-US" });
    expect(res.status).toBe(200);
    error.mockRestore();
  });

  it("returns the reason for a refused move as 400", async () => {
    move.mockRejectedValue(new LanguageMoveError("Language de is not set up on this site"));
    const res = await post({ from: "en", to: "de" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Language de is not set up on this site" });
  });
});
