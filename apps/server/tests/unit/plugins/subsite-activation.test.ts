// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = "155ca2c8-713b-4e65-a5da-7fd309f088fc";
const SITE = "5e291899-3229-49bb-bc32-bed27379ead6";

const state = vi.hoisted(() => ({
  status: "inactive",
  limit: 0 as number | null,
  updates: [] as string[],
}));

vi.mock("../../../src/lib/tenancy/registry.js", () => ({
  installationRootSiteId: async () => ROOT,
}));

vi.mock("../../../src/lib/tenancy/connections.js", () => ({
  eachActiveSite: async (fn: (siteId: string) => Promise<void>) => {
    await fn(SITE);
  },
}));

vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async () => [{ status: state.status }],
    run: async (sql: string) => {
      if (sql.includes("status = 'active'")) {
        state.status = "active";
        state.updates.push("status");
      }
    },
  }),
  getControlDb: async () => ({
    query: async () => (state.limit === null ? [] : [{ limit_value: state.limit }]),
    run: async (sql: string) => {
      if (sql.startsWith("DELETE")) {
        state.limit = null;
        state.updates.push("clear-flag");
      }
      if (sql.startsWith("INSERT")) {
        state.limit = 1;
        state.updates.push("write-flag");
      }
    },
  }),
}));

vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  activatePluginsKeptOnOtherSites: async () => undefined,
}));

const { beginCoreUpdateSubsiteKeep, discardSubsiteActivationKeep, restoreSubsitePluginKeep } = await import("../../../src/lib/plugins/subsite-activation.js");
const { unlockSubsiteActivations } = await import("../../../src/lib/plugins/subsite-activation-lock.js");

beforeEach(() => {
  state.status = "inactive";
  state.limit = 0;
  state.updates = [];
});

describe("restoreSubsitePluginKeep", () => {
  it("turns the subsite plugin back on and removes a flag an update stored as off", async () => {
    await restoreSubsitePluginKeep({
      active: [{ siteId: SITE, pluginId: "justflows.partners" }],
      flags: [{ siteId: SITE, key: "justflows.partners.enabled", limit: null }],
    });
    expect(state.status).toBe("active");
    expect(state.limit).toBeNull();
    expect(state.updates).toEqual(["status", "clear-flag"]);
  });

  it("leaves a flag that was already stored off", async () => {
    await restoreSubsitePluginKeep({
      active: [],
      flags: [{ siteId: SITE, key: "justflows.partners.enabled", limit: 0 }],
    });
    expect(state.updates).toEqual([]);
  });

  it("does not touch the installation root", async () => {
    await restoreSubsitePluginKeep({
      active: [{ siteId: ROOT, pluginId: "justflows.partners" }],
      flags: [{ siteId: ROOT, key: "justflows.partners.enabled", limit: null }],
    });
    expect(state.updates).toEqual([]);
  });
});

describe("beginCoreUpdateSubsiteKeep", () => {
  const keep = {
    active: [{ siteId: SITE, pluginId: "justflows.partners" }],
    flags: [{ siteId: SITE, key: "justflows.partners.enabled", limit: null }],
  };

  /** Run `fn` with JF_ROOT pointed at a fresh temp folder that holds `.updates/`. */
  async function withRoot(fn: (updates: string) => Promise<void>): Promise<void> {
    const prevRoot = process.env.JF_ROOT;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "jf-subsite-keep-"));
    const updates = path.join(root, ".updates");
    fs.mkdirSync(updates);
    process.env.JF_ROOT = root;
    try {
      await fn(updates);
    } finally {
      unlockSubsiteActivations();
      if (prevRoot === undefined) delete process.env.JF_ROOT;
      else process.env.JF_ROOT = prevRoot;
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it("reads the keep file a core update left", async () => {
    await withRoot(async (updates) => {
      fs.writeFileSync(path.join(updates, "subsite-plugin-keep.json"), JSON.stringify(keep));
      await expect(beginCoreUpdateSubsiteKeep()).resolves.toEqual(keep);
      discardSubsiteActivationKeep();
    });
  });

  it.skipIf(process.platform === "win32")("refuses a keep file that is a link", async () => {
    await withRoot(async (updates) => {
      const target = path.join(updates, "elsewhere.json");
      fs.writeFileSync(target, JSON.stringify(keep));
      fs.symlinkSync(target, path.join(updates, "subsite-plugin-keep.json"));
      await expect(beginCoreUpdateSubsiteKeep()).resolves.toBeNull();
    });
  });
});
