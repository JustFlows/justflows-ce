// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => db }));

import { notifyTableWrite } from "../../../src/lib/database/table-writes.js";
import { activeSitePluginIds, clearSitePluginCache } from "../../../src/lib/plugins/site-plugin-ids.js";

beforeEach(() => {
  clearSitePluginCache();
  db.query.mockReset();
});

describe("active plugins per site", () => {
  it("reads each site once within the TTL", async () => {
    db.query.mockImplementation(async (_sql: string, [siteId]: string[]) => [{ plugin_id: `${siteId}.plugin` }]);
    await expect(activeSitePluginIds("a")).resolves.toEqual(new Set(["a.plugin"]));
    await expect(activeSitePluginIds("a")).resolves.toEqual(new Set(["a.plugin"]));
    await expect(activeSitePluginIds("b")).resolves.toEqual(new Set(["b.plugin"]));
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("reads again after a write to the plugins table", async () => {
    db.query.mockResolvedValueOnce([{ plugin_id: "old" }]).mockResolvedValueOnce([{ plugin_id: "new" }]);
    await expect(activeSitePluginIds("a")).resolves.toEqual(new Set(["old"]));
    notifyTableWrite(["UPDATE plugins SET status = 'active' WHERE site_id = ?"]);
    await expect(activeSitePluginIds("a")).resolves.toEqual(new Set(["new"]));
  });

  it("does not cache a failed read", async () => {
    db.query.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce([{ plugin_id: "p" }]);
    await expect(activeSitePluginIds("a")).rejects.toThrow("timeout");
    await expect(activeSitePluginIds("a")).resolves.toEqual(new Set(["p"]));
  });
});
