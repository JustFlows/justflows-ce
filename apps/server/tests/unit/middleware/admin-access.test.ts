import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";

process.env.APP_SECRET = "test-secret-that-is-at-least-32-characters-long";

const adminPath = vi.hoisted(() => ({ path: "/admin" }));
vi.mock("../../../src/lib/admin/admin-path.js", () => ({
  getAdminPathConfig: async () => ({ path: adminPath.path, oldPathBehavior: "not_found" }),
}));
/**
 * A subscriber with nothing beyond reading. Unmocked, the lookup reached for
 * a database, failed, and redirected from the error path: the test passed for
 * the wrong reason, and timed out when that connection attempt ran slow.
 */
const access = vi.hoisted(() => ({ capabilities: ["content:read"] as string[] }));
/** Built-in staff roles edit content; subscribers and plugin roles get `access.capabilities`. */
const STAFF_ROLES = new Set(["administrator", "editor", "author", "contributor"]);
vi.mock("../../../src/lib/auth/access-policy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/auth/access-policy.js")>()),
  getEffectiveAccess: async (_userId: string, _siteId: string, role: string) => ({
    capabilities: STAFF_ROLES.has(role) ? ["content:read", "content:update"] : access.capabilities,
  }),
}));
/**
 * The session as the database sees it. `revoked` stands for a token whose
 * version no longer matches (a password change, "sign out everywhere").
 */
const sessionState = vi.hoisted(() => ({ revoked: false }));
vi.mock("../../../src/lib/auth/auth-session.js", async () => {
  const { getSession } = await import("../../../src/lib/auth/session.js");
  return {
    resolveSession: async (req: Request) => (sessionState.revoked ? null : getSession(req)),
  };
});
/** The request's site; a session issued for another site is not signed in here. */
const tenant = vi.hoisted(() => ({ siteId: "s1" }));
vi.mock("../../../src/lib/tenancy/access.js", () => ({
  sessionMatchesRequestSite: (siteId: string) => siteId === tenant.siteId,
}));
/** One plugin capability for members (SDK `member: true`) and one for staff. */
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getPluginLoader: () => ({
    roleRegistry: { get: () => undefined, all: () => [] },
    capabilityRegistry: {
      all: () => [
        { id: "acme.shopper:assistant", pluginId: "acme.shop", defaultRoles: ["subscriber"], member: true },
        { id: "acme.orders:manage", pluginId: "acme.shop", defaultRoles: ["administrator"] },
      ],
    },
  }),
}));

const { adminAccessGate, adminVisitor } = await import("../../../src/middleware/admin-access.js");
const { createSessionToken } = await import("../../../src/lib/auth/session.js");

function cookieFor(role: string): string {
  return createSessionToken({ userId: "u1", siteId: "s1", role, email: "u@example.com", tv: 0 });
}

function fakeReq(path: string, cookieValue?: string): Request {
  return {
    path,
    cookies: cookieValue ? { jf_session: cookieValue } : {},
  } as unknown as Request;
}

function fakeRes() {
  return { redirect: vi.fn(), setHeader: vi.fn() } as unknown as Response & {
    redirect: ReturnType<typeof vi.fn>;
    setHeader: ReturnType<typeof vi.fn>;
  };
}

describe("adminAccessGate", () => {
  it("redirects to the admin sign-in page when there is no session", async () => {
    adminPath.path = "/admin";
    const req = fakeReq("/admin");
    const res = fakeRes();
    const next = vi.fn();

    adminAccessGate(req, res, next);

    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/admin/login"));
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(res.setHeader).toHaveBeenCalledWith("CDN-Cache-Control", "no-store");
    expect(next).not.toHaveBeenCalled();
  });

  it("sends a visitor of a moved admin to the hidden sign-in, never the public /login", async () => {
    adminPath.path = "/control-room";
    const res = fakeRes();
    adminAccessGate(fakeReq("/admin"), res, vi.fn());
    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/control-room/login"));
    expect(res.redirect).not.toHaveBeenCalledWith("/login");
    adminPath.path = "/admin";
  });

  it("redirects a subscriber to the site instead of the dashboard", async () => {
    const req = fakeReq("/admin", cookieFor("subscriber"));
    const res = fakeRes();
    const next = vi.fn();

    adminAccessGate(req, res, next);

    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/"));
    expect(next).not.toHaveBeenCalled();
  });

  it("redirects a subscriber whose only extra capability is a member capability", async () => {
    access.capabilities = ["content:read", "acme.shopper:assistant"];
    const res = fakeRes();
    const next = vi.fn();
    adminAccessGate(fakeReq("/admin", cookieFor("subscriber")), res, next);
    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/"));
    expect(next).not.toHaveBeenCalled();
    access.capabilities = ["content:read"];
  });

  it("lets a subscriber with a plugin staff capability through", async () => {
    access.capabilities = ["content:read", "acme.shopper:assistant", "acme.orders:manage"];
    const res = fakeRes();
    const next = vi.fn();
    adminAccessGate(fakeReq("/admin", cookieFor("subscriber")), res, next);
    await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
    expect(res.redirect).not.toHaveBeenCalled();
    access.capabilities = ["content:read"];
  });

  it("redirects a subscriber on any admin sub-page, not just the dashboard", async () => {
    const req = fakeReq("/admin/users", cookieFor("subscriber"));
    const res = fakeRes();
    const next = vi.fn();

    adminAccessGate(req, res, next);

    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/"));
  });

  it.each(["administrator", "editor", "author", "contributor"])("lets a %s through", async (role) => {
    const req = fakeReq("/admin", cookieFor(role));
    const res = fakeRes();
    const next = vi.fn();

    adminAccessGate(req, res, next);

    await vi.waitFor(() => expect(next).toHaveBeenCalledOnce());
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("sends a revoked administrator session to the sign-in page", async () => {
    sessionState.revoked = true;
    const res = fakeRes();
    const next = vi.fn();
    adminAccessGate(fakeReq("/admin", cookieFor("administrator")), res, next);
    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/admin/login"));
    expect(next).not.toHaveBeenCalled();
    sessionState.revoked = false;
  });

  it("does not let a session issued for another site in", async () => {
    tenant.siteId = "s2";
    const res = fakeRes();
    const next = vi.fn();
    adminAccessGate(fakeReq("/admin", cookieFor("administrator")), res, next);
    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/admin/login"));
    expect(next).not.toHaveBeenCalled();
    tenant.siteId = "s1";
  });

  it("redirects a plugin role that holds only member capabilities", async () => {
    access.capabilities = ["content:read", "acme.shopper:assistant"];
    const res = fakeRes();
    const next = vi.fn();
    adminAccessGate(fakeReq("/admin", cookieFor("acme.customer")), res, next);
    await vi.waitFor(() => expect(res.redirect).toHaveBeenCalledWith("/"));
    expect(next).not.toHaveBeenCalled();
    access.capabilities = ["content:read"];
  });

  it("never redirects a static asset request, even for a subscriber", () => {
    const req = fakeReq("/admin/assets/index.js", cookieFor("subscriber"));
    const res = fakeRes();
    const next = vi.fn();

    adminAccessGate(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.redirect).not.toHaveBeenCalled();
  });
});

describe("adminVisitor", () => {
  it("tells anonymous, member and staff apart", async () => {
    const res = fakeRes();
    expect(await adminVisitor(fakeReq("/ext/acme/admin"), res)).toBe("anonymous");
    expect(await adminVisitor(fakeReq("/ext/acme/admin", cookieFor("acme.customer")), res)).toBe("member");
    expect(await adminVisitor(fakeReq("/ext/acme/admin", cookieFor("editor")), res)).toBe("staff");
    sessionState.revoked = true;
    expect(await adminVisitor(fakeReq("/ext/acme/admin", cookieFor("editor")), res)).toBe("anonymous");
    sessionState.revoked = false;
  });
});
