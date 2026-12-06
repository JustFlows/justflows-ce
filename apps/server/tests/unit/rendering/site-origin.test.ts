import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SiteHostnameMissingError, siteOrigin } from "../../../src/lib/rendering/site-origin.js";
import { runWithTenant, type TenantRequestContext } from "../../../src/lib/tenancy/context.js";
import { createPluginTenancyApi } from "../../../src/lib/plugins/plugin-tenancy.js";

function site(extra: Partial<TenantRequestContext>): TenantRequestContext {
  return { tenantId: "t", siteId: "sub", hostname: "", userMode: "isolated", databaseMode: "current", rootSite: false, activePluginIds: null, ...extra };
}

beforeEach(() => vi.stubEnv("APP_URL", "https://platform.invalid"));
afterEach(() => vi.unstubAllEnvs());

describe("siteOrigin", () => {
  it("uses the host the site is served on", () => {
    expect(runWithTenant(site({ hostname: "kandzo.justflows.test" }), siteOrigin)).toBe("https://kandzo.justflows.test");
    expect(runWithTenant(site({ hostname: "kandzo.test" }), siteOrigin)).toBe("https://kandzo.test");
  });

  it("never gives a subsite the installation's address: no host throws", () => {
    expect(() => runWithTenant(site({ hostname: "" }), siteOrigin)).toThrow(SiteHostnameMissingError);
    expect(() => runWithTenant(site({ hostname: "bad host" }), siteOrigin)).toThrow(SiteHostnameMissingError);
  });

  it("falls back to APP_URL only for the root site and a single-site install", () => {
    expect(runWithTenant(site({ hostname: "", rootSite: true }), siteOrigin)).toBe("https://platform.invalid");
    expect(siteOrigin()).toBe("https://platform.invalid");
  });
});

describe("tenancy.current()", () => {
  it("passes the site's primary address to plugins", async () => {
    const api = createPluginTenancyApi("demo.plugin", new Set());
    const current = await runWithTenant(site({ hostname: "kandzo.justflows.test", primaryHostname: "kandzo.test" }), () => api.current());
    expect(current).toMatchObject({ hostname: "kandzo.justflows.test", primaryHostname: "kandzo.test" });
    const bare = await runWithTenant(site({ hostname: "kandzo.justflows.test" }), () => api.current());
    expect(bare && "primaryHostname" in bare).toBe(false);
  });
});
