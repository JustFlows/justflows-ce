// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SITE = "6f1c2a9e-1b2c-4d3e-8f90-0123456789ab";

const mocks = vi.hoisted(() => ({ invalidate: vi.fn(async () => undefined) }));
vi.mock("../../../src/lib/cache/jf-cache.js", () => ({
  getJfCache: () => ({ invalidate: mocks.invalidate, enabled: true }),
  cacheStorageDir: () => "/tmp/none",
}));
vi.mock("../../../src/lib/tenancy/context.js", () => ({ getTenantContext: () => ({ siteId: SITE, hostname: "example.com" }) }));
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({ dispatchAction: async () => undefined }),
}));
vi.mock("../../../src/lib/static-export/on-demand-notify.js", () => ({ notifyOnDemand: async () => undefined }));
vi.mock("../../../src/lib/cdn/cdn-settings.js", () => ({ loadActiveCdn: async () => null }));
vi.mock("../../../src/lib/database/db.js", () => ({ getControlDb: async () => ({ query: async () => [] }) }));

import { revalidateOnUpdate, revalidateSelected } from "../../../src/lib/cache/cache-revalidate.js";
import { invalidatePublicPages } from "../../../src/lib/cache/public-cache.js";
import { purgeCdnCache, resetCdnPurgeCooldown } from "../../../src/lib/cdn/cdn-purge.js";
import {
  clearLiteSpeedPurgeQueue,
  objectTag,
  pendingLiteSpeedPurges,
  siteTag,
} from "../../../src/lib/cache/litespeed.js";

const KEYS = ["JF_LITESPEED", "JF_LSCACHE_ENABLED", "CACHE_REVALIDATE_ENABLED", "CACHE_REVALIDATE_OBJECTS"];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of KEYS) saved[key] = process.env[key];
  process.env.JF_LITESPEED = "1";
  process.env.JF_LSCACHE_ENABLED = "1";
  delete process.env.CACHE_REVALIDATE_OBJECTS;
  clearLiteSpeedPurgeQueue();
  resetCdnPurgeCooldown();
});
afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  clearLiteSpeedPurgeQueue();
});

describe("LiteSpeed purges follow cache revalidation", () => {
  it("purges the layers a menu change touches, even while object cache revalidation is off", async () => {
    process.env.CACHE_REVALIDATE_ENABLED = "0";
    const result = await revalidateOnUpdate("menus", { siteId: SITE });
    expect(result.skipped).toBe(true);
    expect(pendingLiteSpeedPurges(SITE).sort()).toEqual([objectTag(SITE, "menus"), objectTag(SITE, "pages")].sort());
  });

  it("uses the CACHE_REVALIDATE_OBJECTS selection", async () => {
    process.env.CACHE_REVALIDATE_ENABLED = "1";
    process.env.CACHE_REVALIDATE_OBJECTS = "theme,site";
    await revalidateOnUpdate("theme", { siteId: SITE });
    expect(pendingLiteSpeedPurges(SITE).sort()).toEqual([objectTag(SITE, "site"), objectTag(SITE, "theme"), siteTag(SITE)].sort());
  });

  it("purges every layer of the current site on a selected clear", async () => {
    await revalidateSelected(["pages", "content"]);
    expect(pendingLiteSpeedPurges(SITE).sort()).toEqual([objectTag(SITE, "content"), objectTag(SITE, "pages")].sort());
  });

  it("purges pages when comments or discussion settings change", async () => {
    await invalidatePublicPages();
    expect(pendingLiteSpeedPurges(SITE)).toEqual([objectTag(SITE, "pages")]);
  });

  it("purges the whole site wherever a CDN purge runs, with or without a CDN", async () => {
    await purgeCdnCache({ siteId: SITE });
    expect(pendingLiteSpeedPurges(SITE)).toEqual([siteTag(SITE)]);
  });

  it("purges everything on a full CDN clear", async () => {
    await purgeCdnCache({ all: true });
    expect(pendingLiteSpeedPurges(SITE)).toEqual(["*"]);
  });

  it("queues nothing while LSCache is off", async () => {
    process.env.JF_LSCACHE_ENABLED = "0";
    await revalidateOnUpdate("content", { siteId: SITE });
    await purgeCdnCache({ siteId: SITE });
    expect(pendingLiteSpeedPurges(SITE)).toEqual([]);
  });
});
