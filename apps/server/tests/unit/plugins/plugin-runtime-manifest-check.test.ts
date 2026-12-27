// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

/**
 * Two plugins whose justflows.json approves no permissions. One's code
 * declares the same; the other's code declares more. Only the first loads.
 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), "jf-manifest-check-"));
function plugin(id: string, codePermissions: string[]): string {
  const dir = path.join(root, id);
  fs.mkdirSync(dir);
  fs.writeFileSync(
    path.join(dir, "justflows.json"),
    JSON.stringify({ id, name: id, version: "1.0.0", license: "MIT", permissions: [], main: "index.js" }),
  );
  fs.writeFileSync(
    path.join(dir, "index.js"),
    `export default {
      manifest: { id: ${JSON.stringify(id)}, name: "x", version: "1.0.0", license: "MIT", permissions: ${JSON.stringify(codePermissions)}, main: "index.js" },
      async activate() {},
    };`,
  );
  return dir;
}
const honest = plugin("acme.honest", []);
const greedy = plugin("acme.greedy", ["users:write"]);

vi.stubEnv("APP_URL", "http://localhost:3000");
vi.stubEnv("APP_SECRET", "test-secret-test-secret-test-secret-00");
vi.stubEnv("DATABASE_DRIVER", "postgres");
vi.stubEnv("DATABASE_URL", "postgres://test:test@127.0.0.1:1/test");

const rows = [
  { plugin_id: "acme.honest", manifest: { id: "acme.honest", version: "1.0.0", bundledPath: honest } },
  { plugin_id: "acme.greedy", manifest: { id: "acme.greedy", version: "1.0.0", bundledPath: greedy } },
];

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

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("loading a plugin whose code manifest differs from justflows.json", () => {
  it("loads the matching plugin and refuses the one asking for more", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runtime.ensurePluginRuntime();
    expect(runtime.getPluginLoader()?.getPlugin("acme.honest")?.state).toBe("active");
    expect(runtime.getPluginLoader()?.getPlugin("acme.greedy")?.state).not.toBe("active");
    expect(error).toHaveBeenCalledWith(expect.stringContaining("not loaded"), '"permissions"', '"acme.greedy"');
    error.mockRestore();
  });
});
