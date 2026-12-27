// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ query: vi.fn(), legacySite: vi.fn() }));
vi.mock("../../../src/lib/database/db.js", () => ({ getControlDb: async () => ({ query: m.query }) }));
vi.mock("../../../src/lib/settings/site-settings.js", () => ({ getSiteId: m.legacySite }));
import { activeSiteIds, eachActiveSite } from "../../../src/lib/tenancy/connections.js";
beforeEach(() => { vi.resetAllMocks(); m.legacySite.mockResolvedValue("inactive"); process.env.JF_MULTISITE = "true"; });
afterEach(() => { delete process.env.JF_MULTISITE; });
describe("background work on active sites", () => {
 it("does not fall back to a suspended site when no workspaces are active", async () => {
   m.query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "inactive" }]);
   const work = vi.fn();
   await eachActiveSite(work);
   expect(work).not.toHaveBeenCalled();
   expect(m.legacySite).not.toHaveBeenCalled();
   expect(m.query).toHaveBeenCalledWith(expect.stringContaining("s.status = 'active' AND t.status = 'active'"), []);
 });
 it("does not perform work when the registry is unreachable", async () => {
   m.query.mockRejectedValue(new Error("connection refused"));
   const work = vi.fn();
   await expect(eachActiveSite(work)).rejects.toThrow("connection refused");
   expect(work).not.toHaveBeenCalled();
 });
 it("limits the work to the sites of one workspace", async () => {
   m.query.mockResolvedValueOnce([{ id: "site-a", tenant_id: "ws-a", database_choice: "inherit", database_mode: "current" }]);
   const work = vi.fn();
   await eachActiveSite(work, { tenantId: "ws-a" });
   expect(m.query).toHaveBeenCalledWith(expect.stringContaining("AND s.tenant_id = ?"), ["ws-a"]);
   expect(work).toHaveBeenCalledWith("site-a");
 });
 it("keeps pre-tenancy single-site support", async () => {
   m.query.mockRejectedValue({ code: "42P01" });
   const work = vi.fn();
   await eachActiveSite(work);
   expect(work).toHaveBeenCalledWith("inactive");
 });
});

describe("bounded registry activity checks", () => {
 it("checks deduplicated sites in bounded batches", async () => {
   m.query.mockImplementation(async (_sql, ids) => ids.map((id: string) => ({ id })));
   const ids = Array.from({ length: 220 }, (_, i) => `site-${i}`);
   expect((await activeSiteIds([...ids, ...ids])).size).toBe(220);
   expect(m.query).toHaveBeenCalledTimes(3);
   expect(m.query.mock.calls.every((call) => call[1].length <= 100)).toBe(true);
 });
 it("excludes suspended sites and avoids queries for empty input", async () => {
   expect((await activeSiteIds([])).size).toBe(0);
   expect(m.query).not.toHaveBeenCalled();
   m.query.mockResolvedValue([{ id: "active" }]);
   expect(await activeSiteIds(["active", "suspended"])).toEqual(new Set(["active"]));
 });
});

describe("with multisite off", () => {
 const rows = [
   { id: "root", tenant_id: "ws-root", database_choice: "inherit", database_mode: "current" },
   { id: "left-over", tenant_id: "ws-shop", database_choice: "inherit", database_mode: "current" },
 ];
 it("runs background work only on the installation's main site", async () => {
   delete process.env.JF_MULTISITE;
   m.query.mockImplementation(async (sql: string) => (sql.includes("ORDER BY created_at ASC") ? [{ id: "root" }] : rows));
   const work = vi.fn();
   await eachActiveSite(work);
   expect(work.mock.calls).toEqual([["root"]]);
 });
 it("counts only the main site as active", async () => {
   delete process.env.JF_MULTISITE;
   m.query.mockImplementation(async (sql: string, ids?: string[]) => (sql.includes("ORDER BY created_at ASC") ? [{ id: "root" }] : (ids ?? []).map((id) => ({ id }))));
   expect(await activeSiteIds(["root", "left-over"])).toEqual(new Set(["root"]));
 });
});
