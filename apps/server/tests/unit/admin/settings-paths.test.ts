// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { LEGACY_SETTINGS_PATHS, currentSettingsPath } from "../../../src/lib/admin/settings-paths.js";
import { redirectToSettingsPath } from "../../../src/lib/admin/admin-ssr.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Settings page addresses", () => {
  it("moves every old Settings address, and anything below it, under /admin/settings", () => {
    expect(currentSettingsPath("/admin/languages")).toBe("/admin/settings/languages");
    expect(currentSettingsPath("/admin/emails")).toBe("/admin/settings/emails");
    expect(currentSettingsPath("/admin/redirects")).toBe("/admin/settings/redirects");
    expect(currentSettingsPath("/admin/users/me")).toBe("/admin/settings/account");
    expect(currentSettingsPath("/admin/security/account")).toBe("/admin/settings/account");
    expect(currentSettingsPath("/admin/security")).toBe("/admin/settings/security");
    expect(currentSettingsPath("/admin/security/audit/settings")).toBe("/admin/settings/security/audit/settings");
    expect(currentSettingsPath("/admin/health")).toBe("/admin/settings/diagnostics");
    expect(currentSettingsPath("/admin/updates")).toBe("/admin/settings/updates");
  });

  it("leaves current and unrelated addresses alone", () => {
    for (const path of ["/admin", "/admin/users", "/admin/users/u1", "/admin/settings", "/admin/settings/languages", "/admin/securityx", "/admin/plugins/acme.tools"]) {
      expect(currentSettingsPath(path), path).toBeNull();
    }
  });

  it("never sends an address back to an old one", () => {
    for (const [, to] of LEGACY_SETTINGS_PATHS) {
      expect(to.startsWith("/admin/settings/"), to).toBe(true);
      expect(currentSettingsPath(to), to).toBeNull();
    }
  });

  it("redirects a full page load permanently, on the site's admin path, with the query", async () => {
    vi.stubEnv("JF_ADMIN_PATH_RECOVERY", "/team-desk");
    const redirect = vi.fn();
    const setHeader = vi.fn();
    const req = { originalUrl: "/team-desk/emails?template=core.welcome" } as unknown as Request;
    const res = { redirect, setHeader } as unknown as Response;
    await redirectToSettingsPath(req, res, currentSettingsPath("/admin/emails")!);
    expect(redirect).toHaveBeenCalledWith(301, "/team-desk/settings/emails?template=core.welcome");
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  });
});
