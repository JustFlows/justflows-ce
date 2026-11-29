// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const SITE = "374af86f-818b-4648-843d-6f94faf46499";
const ROOT = "a3c97e7a-1d52-4237-9b7a-9de90700003a";

const calls = vi.hoisted(() => ({
  cleared: [] as Array<{ hostname: string; rootSite: boolean }>,
  invalidated: [] as string[],
  cdn: [] as unknown[],
  audit: [] as unknown[][],
  pluginAssets: 0,
  exportResult: { ok: true, removed: true } as { ok: boolean; removed: boolean; reason?: string },
}));

vi.mock("../../../src/lib/database/db.js", () => ({
  getControlDb: async () => ({
    query: async () => [{ hostname: "network-switch-notes.justflows.com" }, { hostname: "roxi.example" }],
    run: async (_sql: string, params: unknown[]) => {
      calls.audit.push(params);
    },
  }),
}));
vi.mock("../../../src/lib/tenancy/registry.js", () => ({ installationRootSiteId: async () => ROOT }));
vi.mock("../../../src/lib/tenancy/site-users.js", async () => {
  const { runWithTenant } = await import("../../../src/lib/tenancy/context.js");
  return {
    withSiteUsers: async (siteId: string, fn: () => Promise<unknown>) => ({
      ok: true,
      value: await runWithTenant(
        { tenantId: "t", siteId, hostname: "", userMode: "isolated", databaseMode: "current", rootSite: false, activePluginIds: null },
        fn,
      ),
    }),
  };
});
vi.mock("../../../src/lib/static-export/index.js", async () => {
  const { getTenantContext } = await import("../../../src/lib/tenancy/context.js");
  return {
    clearStaticExport: async () => {
      const context = getTenantContext()!;
      calls.cleared.push({ hostname: context.hostname, rootSite: Boolean(context.rootSite) });
      return { ...calls.exportResult, outDir: "x" };
    },
  };
});
vi.mock("../../../src/lib/cache/jf-cache.js", () => ({
  getJfCache: () => ({ invalidate: async (prefix: string) => void calls.invalidated.push(prefix) }),
}));
vi.mock("../../../src/lib/cdn/cdn-purge.js", () => ({ purgeCdnCache: async (opts: unknown) => void calls.cdn.push(opts) }));
vi.mock("../../../src/lib/plugins/plugin-assets.js", () => ({ clearPluginAssetsCache: () => void (calls.pluginAssets += 1) }));

const { flushSiteCaches } = await import("../../../src/lib/tenancy/site-cache-flush.js");

beforeEach(() => {
  calls.cleared = [];
  calls.invalidated = [];
  calls.cdn = [];
  calls.audit = [];
  calls.pluginAssets = 0;
  calls.exportResult = { ok: true, removed: true };
});

describe("flushSiteCaches", () => {
  it("clears a website's export under each hostname, its cache entries, and its CDN pages", async () => {
    const outcome = await flushSiteCaches(SITE, ROOT);
    expect(outcome).toEqual({ ok: true, result: { staticExportRemoved: true, staticExportErrors: [] } });
    expect(calls.cleared).toEqual([
      { hostname: "network-switch-notes.justflows.com", rootSite: false },
      { hostname: "roxi.example", rootSite: false },
    ]);
    expect(calls.invalidated).toEqual([`s:${SITE}:`]);
    expect(calls.cdn).toEqual([{ siteId: SITE }]);
    expect(calls.pluginAssets).toBe(1);
    expect(calls.audit[0]).toEqual(expect.arrayContaining([ROOT, SITE, "static_export=removed"]));
  });

  it("clears the main site's single export folder", async () => {
    await flushSiteCaches(ROOT, null);
    expect(calls.cleared).toEqual([{ hostname: "network-switch-notes.justflows.com", rootSite: true }]);
  });

  it("reports an export folder it could not clear", async () => {
    calls.exportResult = { ok: false, removed: false, reason: "no manifest" };
    const outcome = await flushSiteCaches(SITE, null);
    expect(outcome.ok && outcome.result.staticExportErrors).toEqual([
      "network-switch-notes.justflows.com: no manifest",
      "roxi.example: no manifest",
    ]);
  });

  it("refuses an id that is not a website id, so it never clears every site's cache", async () => {
    expect(await flushSiteCaches("not-a-site", null)).toMatchObject({ ok: false, status: 404 });
    expect(calls.invalidated).toEqual([]);
    expect(calls.cleared).toEqual([]);
  });
});
