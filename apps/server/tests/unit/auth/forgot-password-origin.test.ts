// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A reset link names the site the account belongs to, never the
 * installation's own address: on a subsite that address is another site.
 */
const state = vi.hoisted(() => ({ origin: null as string | null }));
const sendTemplateMail = vi.fn(async (_input: { values: Record<string, string> }) => ({ ok: true as const }));

vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async () => [{ id: "user-1", email: "sam@example.com", display_name: "Sam", role: "subscriber" }],
    run: async () => undefined,
  }),
}));
vi.mock("../../../src/lib/settings/site-settings.js", () => ({ getSiteId: async () => "subsite-1" }));
vi.mock("../../../src/lib/settings/general-settings.js", () => ({
  getGeneralSettings: async () => ({ passwordResetEnabled: true, passwordResetRoles: [], defaultRole: "subscriber" }),
}));
vi.mock("../../../src/lib/auth/password-reset-db.js", () => ({
  createPasswordReset: async () => ({ token: "tok", expiresAt: new Date(Date.now() + 30 * 60_000) }),
  findLiveReset: async () => null,
  redeemPasswordReset: async () => null,
  resetTtlMinutes: () => 30,
}));
vi.mock("../../../src/lib/email/email-asset-url.js", () => ({
  emailSiteOrigin: async () => state.origin,
  primarySiteOrigin: async () => state.origin,
}));
vi.mock("../../../src/lib/email/mail.js", () => ({ sendTemplateMail }));
vi.mock("../../../src/lib/security/audit-log.js", () => ({ auditLog: vi.fn() }));
vi.mock("../../../src/lib/auth/frontend-shoppers.js", () => ({ frontendAccountLink: () => null }));
vi.mock("../../../src/lib/auth/auth-surface.js", () => ({
  accountSurface: async () => "site",
  authPagePath: async (_surface: string, page: string) => `/${page}`,
}));

const { processForgotPassword } = await import("../../../src/lib/auth/password-reset.js");

const savedAppUrl = process.env.APP_URL;
beforeEach(() => {
  process.env.APP_URL = "https://installation.example.com";
  state.origin = null;
  sendTemplateMail.mockClear();
});
afterEach(() => {
  if (savedAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = savedAppUrl;
});

describe("forgot password link", () => {
  it("opens on the subsite's own domain", async () => {
    state.origin = "https://shop.example.org";
    await processForgotPassword("sam@example.com", { ip: null, userAgent: null });
    expect(sendTemplateMail.mock.calls[0]![0].values["action_url"]).toBe("https://shop.example.org/reset-password?token=tok");
  });

  it("never falls back to the installation's address for a site without one", async () => {
    await processForgotPassword("sam@example.com", { ip: null, userAgent: null });
    expect(sendTemplateMail.mock.calls[0]![0].values["action_url"]).not.toContain("installation.example.com");
  });
});
