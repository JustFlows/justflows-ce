// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  mods: null as Record<string, unknown> | null,
  logoUrl: "",
  pages: [] as Array<{ id: string }>,
  factors: { totp: false, passkeys: 0 },
  domainsOffered: false,
  domains: [] as Array<{ kind: string; verified: boolean }>,
  dbFails: false,
};

vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async () => {
      if (state.dbFails) throw new Error("db down");
      return state.pages;
    },
  }),
}));
vi.mock("../../../src/lib/auth/mfa-policy.js", () => ({ secondFactorsOf: async () => state.factors }));
vi.mock("../../../src/lib/domains/custom-domains.js", () => ({
  domainAccess: async () => ({ available: state.domainsOffered, allowed: state.domainsOffered }),
  listSiteDomains: async () => state.domains,
}));
vi.mock("../../../src/lib/themes/themes-db.js", () => ({ getActiveTheme: async () => ({ theme_id: "justflows.default" }) }));
vi.mock("../../../src/lib/themes/theme-customize.js", () => ({
  getThemeMods: async () => state.mods,
  defaultModsFromSchema: () => ({}),
  mergeMods: (a: Record<string, unknown>, b: Record<string, unknown>) => ({ ...a, ...b }),
  getSiteIdentity: async () => ({ logoUrl: state.logoUrl }),
}));

const { loadSetupSteps } = await import("../../../src/lib/admin/dashboard-setup.js");

beforeEach(() => {
  Object.assign(state, {
    mods: null,
    logoUrl: "",
    pages: [],
    factors: { totp: false, passkeys: 0 },
    domainsOffered: false,
    domains: [],
    dbFails: false,
  });
});

describe("loadSetupSteps", () => {
  it("lists open steps for a new site, without the domain step where domains are not offered", async () => {
    expect(await loadSetupSteps("site-1", "user-1")).toEqual([
      { id: "identity", done: false, href: "/admin/themes/customize" },
      { id: "theme", done: false, href: "/admin/themes" },
      { id: "page", done: false, href: "/admin/content/new?type=page" },
      { id: "mfa", done: false, href: "/admin/settings/account" },
    ]);
  });

  it("marks steps done from what the site already has", async () => {
    Object.assign(state, {
      mods: { colors: { primary: "#000" } },
      logoUrl: "/uploads/logo.png",
      pages: [{ id: "p1" }],
      factors: { totp: false, passkeys: 1 },
      domainsOffered: true,
      domains: [{ kind: "custom", verified: true }],
    });
    const steps = await loadSetupSteps("site-1", "user-1");
    expect(steps.map((step) => step.id)).toEqual(["identity", "theme", "page", "domain", "mfa"]);
    expect(steps.every((step) => step.done)).toBe(true);
  });

  it("counts an unverified custom domain as not connected", async () => {
    Object.assign(state, { domainsOffered: true, domains: [{ kind: "custom", verified: false }, { kind: "primary", verified: true }] });
    expect((await loadSetupSteps("site-1", "user-1")).find((step) => step.id === "domain")?.done).toBe(false);
  });

  it("treats a failed read as not done instead of failing", async () => {
    state.dbFails = true;
    expect((await loadSetupSteps("site-1", "user-1")).find((step) => step.id === "page")?.done).toBe(false);
  });
});
