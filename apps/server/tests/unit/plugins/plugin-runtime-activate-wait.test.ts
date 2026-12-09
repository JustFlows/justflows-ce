// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

/**
 * A plugin whose `activate` waits on something that waits for every plugin
 * to be active, the way `ctx.content.listPublished` builds permalinks.
 * Before the fix, the runtime waited on that `activate` and the plugin waited
 * on the runtime, so the site never finished starting.
 */
const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "jf-activate-wait-"));
fs.writeFileSync(
  path.join(checkout, "index.js"),
  `export default {
    manifest: { id: "acme.reader", name: "Reader", version: "1.0.0", license: "MIT", permissions: [], main: "index.js" },
    async activate(ctx) {
      const seen = await globalThis.__jfActivateWait.during();
      globalThis.__jfActivateWait.seen = seen;
      ctx.hooks.filter("acme.reader.ready", () => true);
    },
  };`,
);

vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("APP_SECRET", "test-secret-test-secret-test-secret-00");
vi.stubEnv("DATABASE_DRIVER", "postgres");
vi.stubEnv("DATABASE_URL", "postgres://test:test@127.0.0.1:1/test");

const rows = [{ plugin_id: "acme.reader", manifest: { id: "acme.reader", version: "1.0.0", bundledPath: checkout } }];

vi.mock("../../../src/middleware/install-guard.js", () => ({ isInstalled: () => true }));
vi.mock("../../../src/lib/themes/themes-db.js", () => ({ getSiteId: async () => "site-1" }));
vi.mock("../../../src/lib/tenancy/registry.js", () => ({ installationRootSiteId: async () => null }));
vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({ query: async (sql: string) => (sql.includes("FROM plugins") ? rows : []), run: async () => undefined }),
  getControlDb: async () => ({ query: async () => [], run: async () => undefined }),
}));
vi.mock("../../../src/lib/plugins/plugin-root-manifest.js", () => ({
  withRootPluginManifests: async (_siteId: string, list: unknown[]) => list,
  rootPluginManifests: async () => new Map(),
}));

const runtime = await import("../../../src/lib/plugins/plugin-runtime.js");
const { pluginBootProgress } = await import("../../../src/lib/plugins/boot-progress.js");

const probe: { during: () => Promise<unknown>; seen?: unknown } = {
  during: async () => {
    const progress = pluginBootProgress();
    await runtime.ensurePluginRuntime();
    return progress;
  },
};
(globalThis as Record<string, unknown>).__jfActivateWait = probe;

afterAll(() => {
  fs.rmSync(checkout, { recursive: true, force: true });
  delete (globalThis as Record<string, unknown>).__jfActivateWait;
});

describe("a plugin that waits on the runtime from activate", () => {
  it("does not hang the start, and the plugin ends up active", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await Promise.race([
      runtime.ensurePluginRuntime(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("runtime start hung")), 5_000)),
    ]);
    expect(runtime.getPluginLoader()?.getPlugin("acme.reader")?.state).toBe("active");
    expect(await runtime.getRuntimeHooks().applyFilter("acme.reader.ready", false, {})).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"acme.reader" called the host from activate'));
    warn.mockRestore();
  });

  it("reports which plugin was starting, and ready once all have started", () => {
    expect(probe.seen).toMatchObject({ phase: "plugins", pluginId: "acme.reader" });
    expect(pluginBootProgress()).toEqual({ phase: "ready" });
  });

  it("still waits for the runtime outside a plugin's activate", async () => {
    await expect(runtime.ensurePluginRuntime()).resolves.toBeUndefined();
  });
});

describe("activate time limit from the environment", () => {
  it("reads JF_PLUGIN_ACTIVATE_TIMEOUT_SECONDS, capped at an hour", () => {
    expect(runtime.activateTimeoutFromEnv({})).toBeUndefined();
    expect(runtime.activateTimeoutFromEnv({ JF_PLUGIN_ACTIVATE_TIMEOUT_SECONDS: "120" })).toBe(120_000);
    expect(runtime.activateTimeoutFromEnv({ JF_PLUGIN_ACTIVATE_TIMEOUT_SECONDS: "0" })).toBeUndefined();
    expect(runtime.activateTimeoutFromEnv({ JF_PLUGIN_ACTIVATE_TIMEOUT_SECONDS: "soon" })).toBeUndefined();
    expect(runtime.activateTimeoutFromEnv({ JF_PLUGIN_ACTIVATE_TIMEOUT_SECONDS: "99999" })).toBe(3_600_000);
  });
});
