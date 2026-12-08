// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Site settings by `site|key`, and every read with whether it ran on the root's database. */
const settings = new Map<string, unknown>();
const reads: Array<{ site: string; onRootDatabase: boolean }> = [];
let rootId: string | null = "root";
let onRootDatabase = false;

vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (site: string, key: string) => {
    reads.push({ site, onRootDatabase });
    return settings.get(`${site}|${key}`) ?? null;
  },
}));
vi.mock("../../../src/lib/tenancy/registry.js", () => ({ installationRootSiteId: async () => rootId }));
vi.mock("../../../src/lib/tenancy/provision.js", () => ({
  runWithSiteDatabase: async <T,>(site: string, fn: () => Promise<T>) => {
    onRootDatabase = site === "root";
    try {
      return await fn();
    } finally {
      onRootDatabase = false;
    }
  },
}));

const { installationAllowsBeta } = await import("../../../src/lib/extensions/marketplace-beta.js");

beforeEach(() => {
  settings.clear();
  reads.length = 0;
  rootId = "root";
});

describe("beta Marketplace installs are the installation root's choice", () => {
  it("follows the root's setting on the root", async () => {
    expect(await installationAllowsBeta("root")).toBe(false);
    settings.set("root|marketplace_allow_beta", true);
    expect(await installationAllowsBeta("root")).toBe(true);
  });

  it("follows the root's setting on another site, read on the root's database, and ignores the site's own", async () => {
    settings.set("shop|marketplace_allow_beta", true);
    expect(await installationAllowsBeta("shop")).toBe(false);
    settings.set("root|marketplace_allow_beta", true);
    settings.set("shop|marketplace_allow_beta", false);
    expect(await installationAllowsBeta("shop")).toBe(true);
    expect(reads).toEqual(Array(2).fill({ site: "root", onRootDatabase: true }));
  });

  it("uses the site's own setting when there is no known root (a single site)", async () => {
    rootId = null;
    settings.set("solo|marketplace_allow_beta", true);
    expect(await installationAllowsBeta("solo")).toBe(true);
  });
});
