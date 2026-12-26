// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

/**
 * Public signup with "Send a verification email" on: the signup answers 202
 * without creating anything, the link opens a page whose button confirms,
 * and a GET alone never creates the site.
 */
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  create: vi.fn(async () => ({ ok: true, hostname: "demo.example.com" })),
  start: vi.fn(async () => ({ ok: true, expiresAt: "2026-12-01T12:00:00.000Z" })),
  find: vi.fn(),
  confirm: vi.fn(),
  root: true,
  siteId: undefined as string | undefined,
  origin: null as string | null,
}));
vi.mock("../../../../src/lib/tenancy/access.js", () => ({ isInstallationRootRequest: () => mocks.root }));
vi.mock("../../../../src/lib/tenancy/context.js", () => ({
  getTenantContext: () => (mocks.siteId ? { siteId: mocks.siteId, rootSite: mocks.root } : undefined),
}));
vi.mock("../../../../src/lib/email/email-asset-url.js", () => ({ emailSiteOrigin: async () => mocks.origin }));
vi.mock("../../../../src/lib/database/db.js", () => ({ getControlDb: async () => ({ query: mocks.query }) }));
vi.mock("../../../../src/lib/tenancy/provision.js", () => ({ createWorkspace: mocks.create }));
vi.mock("../../../../src/lib/security/rate-limit.js", () => ({ clientIp: () => "test", consumeRateLimit: () => true, rateLimitRetryAfter: () => 0 }));
vi.mock("../../../../src/lib/tenancy/pending-signups.js", () => ({
  startPendingSignup: mocks.start,
  findPendingSignup: mocks.find,
  confirmPendingSignup: mocks.confirm,
}));
const { default: router } = await import("../../../../src/routes/public/signup.js");

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use("/api/signup", router);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/signup`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  for (const mock of [mocks.create, mocks.start, mocks.find, mocks.confirm]) mock.mockClear();
  mocks.root = true;
  mocks.siteId = undefined;
  mocks.origin = null;
  mocks.query.mockResolvedValue([{ value: { signupEnabled: true, baseDomain: "example.com", signupVerifyEmail: true, signupVerifyHours: 48 } }]);
});

const signup = () =>
  fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "Ada@Example.com", password: "long-test-password", displayName: "Ada", siteName: "Demo", slug: "demo" }),
  });
const token = "A".repeat(43);

it("mails a link instead of creating the site", async () => {
  const res = await signup();
  expect(res.status).toBe(202);
  expect(await res.json()).toMatchObject({ ok: true, pending: true, hostname: "demo.example.com", email: "ada@example.com" });
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.start).toHaveBeenCalledWith(
    expect.objectContaining({ email: "ada@example.com", hostname: "demo.example.com", siteUrl: expect.stringContaining("demo.example.com") }),
    { hours: 48, verifyBaseUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/api\/signup\/verify$/) },
  );
});

/** The Host header of the signup request must not decide where the token goes. */
it("links to the main site's stored address whatever host the signup names", async () => {
  mocks.siteId = "root-site";
  mocks.origin = "https://platform.example.com";
  const res = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-host": "attacker.example.net", host: "attacker.example.net" },
    body: JSON.stringify({ email: "ada@example.com", password: "long-test-password", displayName: "Ada", siteName: "Demo", slug: "demo" }),
  });
  expect(res.status).toBe(202);
  expect(mocks.start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ verifyBaseUrl: "https://platform.example.com/api/signup/verify" }));
});

it("is not served on a site other than the main one", async () => {
  mocks.root = false;
  mocks.siteId = "subsite";
  expect((await signup()).status).toBe(404);
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});

it("creates the site at once while verification is off", async () => {
  mocks.query.mockResolvedValue([{ value: { signupEnabled: true, baseDomain: "example.com" } }]);
  expect((await signup()).status).toBe(201);
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.create).toHaveBeenCalledOnce();
});

it("passes on why a signup cannot wait for confirmation", async () => {
  mocks.start.mockResolvedValueOnce({ ok: false, status: 409, error: "That hostname is already in use." } as never);
  const res = await signup();
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "That hostname is already in use." });
});

it("opens a confirmation page that does not confirm by itself", async () => {
  mocks.find.mockResolvedValueOnce({ siteName: "Demo <b>", hostname: "demo.example.com", email: "ada@example.com" });
  const res = await fetch(`${base}/verify?token=${token}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const html = await res.text();
  expect(html).toContain('<form method="post" action="/api/signup/verify">');
  expect(html).toContain(`value="${token}"`);
  expect(html).toContain("Demo &lt;b&gt;");
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it("says when a link is unknown or expired", async () => {
  mocks.find.mockResolvedValueOnce(null);
  const res = await fetch(`${base}/verify?token=nope`);
  expect(res.status).toBe(410);
  expect(await res.text()).toContain("already used or has expired");
});

it("creates the site on confirmation and links to its sign-in", async () => {
  mocks.confirm.mockResolvedValueOnce({ ok: true, hostname: "demo.example.com", url: "https://demo.example.com", adminUrl: "https://demo.example.com/admin" });
  const res = await fetch(`${base}/verify`, { method: "POST", body: new URLSearchParams({ token }), redirect: "manual" });
  expect(mocks.confirm).toHaveBeenCalledWith(token);
  expect(res.status).toBe(201);
  expect(await res.text()).toContain('href="https://demo.example.com/admin"');
});

it("explains a confirmation that could not create the site", async () => {
  mocks.confirm.mockResolvedValueOnce({ ok: false, status: 409, error: "That hostname is already in use." });
  const res = await fetch(`${base}/verify`, { method: "POST", body: new URLSearchParams({ token }) });
  expect(res.status).toBe(409);
  expect(await res.text()).toContain("That hostname is already in use.");
});

it("links to the platform's own website when a confirmation page is set", async () => {
  mocks.query.mockResolvedValue([{ value: { signupEnabled: true, baseDomain: "example.com", signupVerifyEmail: true, signupVerifyUrl: "https://www.example.com/signup/verify" } }]);
  expect((await signup()).status).toBe(202);
  expect(mocks.start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ verifyBaseUrl: "https://www.example.com/signup/verify" }));
});

/** That website's page reads and confirms the signup as JSON, so visitors never see this installation's address. */
it("answers a website's confirmation page in JSON", async () => {
  mocks.find.mockResolvedValueOnce({ siteName: "Demo", hostname: "demo.example.com", email: "ada@example.com" });
  const read = await fetch(`${base}/verify?token=${token}`, { headers: { accept: "application/json" } });
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual({ ok: true, siteName: "Demo", hostname: "demo.example.com", email: "ada@example.com" });
  mocks.find.mockResolvedValueOnce(null);
  const gone = await fetch(`${base}/verify?token=${token}`, { headers: { accept: "application/json" } });
  expect(gone.status).toBe(410);
  expect(await gone.json()).toMatchObject({ code: "link_expired" });

  mocks.confirm.mockResolvedValueOnce({ ok: true, hostname: "demo.example.com", url: "https://demo.example.com", adminUrl: "https://demo.example.com/admin" });
  const done = await fetch(`${base}/verify`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ token }) });
  expect(done.status).toBe(201);
  expect(await done.json()).toEqual({ ok: true, hostname: "demo.example.com", url: "https://demo.example.com", adminUrl: "https://demo.example.com/admin" });
  mocks.confirm.mockResolvedValueOnce({ ok: false, status: 409, error: "That hostname is already in use." });
  const taken = await fetch(`${base}/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  expect(taken.status).toBe(409);
  expect(await taken.json()).toEqual({ error: "That hostname is already in use." });
});
