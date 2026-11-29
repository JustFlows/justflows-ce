// SPDX-License-Identifier: MIT

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Which site the current request belongs to, and each site's active plugin rows. */
const state = vi.hoisted(() => ({
  siteId: "site-a" as string | null,
  rows: new Map<string, Array<{ plugin_id: string; manifest: string }>>(),
}));

vi.mock("../../../src/lib/themes/themes-db.js", () => ({ getSiteId: async () => state.siteId }));
vi.mock("../../../src/lib/plugins/plugin-root-manifest.js", () => ({
  withRootPluginManifests: async (_siteId: string, rows: unknown[]) => rows,
}));
vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async (_sql: string, params: string[]) => state.rows.get(params[0]!) ?? [],
  }),
}));

const { clearPluginAssetsCache, getPluginBundle, renderPluginAssetHeadHtml } = await import(
  "../../../src/lib/plugins/plugin-assets.js"
);

const dir = mkdtempSync(path.join(tmpdir(), "jf-assets-site-"));
writeFileSync(path.join(dir, "widget.js"), "window.widget = true;");

afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  clearPluginAssetsCache();
  state.rows.clear();
  state.rows.set("site-a", [
    { plugin_id: "justflows.widget", manifest: JSON.stringify({ installedPath: dir, assets: { dir: ".", scripts: ["widget.js"] } }) },
  ]);
});

describe("plugin asset bundle per site", () => {
  it("does not give one site's bundle to a site without plugins", async () => {
    state.siteId = "site-a";
    expect(await renderPluginAssetHeadHtml()).toMatch(/jf-plugins\.[0-9a-f]+\.js/);

    state.siteId = "site-b";
    expect(await renderPluginAssetHeadHtml()).toBe("");
    expect(await getPluginBundle("js", "0000000000000000")).toBeNull();

    state.siteId = "site-a";
    expect((await getPluginBundle("js", "0000000000000000"))?.code).toContain("window.widget = true;");
  });

  it("emits nothing outside a site", async () => {
    state.siteId = null;
    expect(await renderPluginAssetHeadHtml()).toBe("");
  });
});
