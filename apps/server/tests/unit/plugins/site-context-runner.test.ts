// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";

/**
 * Scheduled publishing and webhook delivery dispatch hooks from jobs. Run in
 * the site's own context, a plugin switched off there is skipped
 * (`allowPluginHook`) instead of hearing every site's events.
 */
const db = vi.hoisted(() => ({ queries: 0 }));
vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async (sql: string) => {
      db.queries += 1;
      return sql.includes("FROM plugins") ? [{ plugin_id: "acme.seo" }, { plugin_id: "acme.held" }] : [];
    },
  }),
  getControlDb: async () => ({ query: async () => [] }),
}));
vi.mock("../../../src/lib/tenancy/site-features.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/tenancy/site-features.js")>()),
  pluginsTurnedOff: async () => new Set(["acme.held"]),
}));
vi.mock("../../../src/lib/tenancy/registry.js", () => ({ installationRootSiteId: async () => "root" }));
vi.mock("../../../src/lib/tenancy/primary-hostname.js", () => ({ primarySiteHostname: async () => null, siteHostname: async () => "b.test" }));

const { siteContextRunner } = await import("../../../src/lib/plugins/plugin-jobs.js");
const { allowPluginHook } = await import("../../../src/lib/tenancy/site-features.js");
const { getTenantContext } = await import("../../../src/lib/tenancy/context.js");

describe("siteContextRunner", () => {
  it("runs job work in the site's context, so its switched-off plugins are skipped", async () => {
    const inSite = siteContextRunner();
    const seen = await inSite("site-b", async () => {
      const context = getTenantContext();
      return {
        siteId: context?.siteId,
        active: allowPluginHook("acme.seo", "site-b", "site", context),
        held: allowPluginHook("acme.held", "site-b", "site", context),
      };
    });
    expect(seen).toEqual({ siteId: "site-b", active: true, held: false });
    /** Without a context the gate let every plugin through. */
    expect(allowPluginHook("acme.held", "site-b", "site", undefined)).toBe(true);
  });

  it("reads each site's context once per runner", async () => {
    const inSite = siteContextRunner();
    db.queries = 0;
    await inSite("site-c", async () => undefined);
    const first = db.queries;
    await inSite("site-c", async () => undefined);
    expect(db.queries).toBe(first);
  });
});
