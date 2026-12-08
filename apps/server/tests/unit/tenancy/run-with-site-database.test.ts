// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";
import type { DbClient } from "../../../src/lib/database/db.js";

/** The installation database: it knows the root site, which has no database of its own. */
const control = {
  query: async () => [{ tenant_id: "t1", database_choice: "inherit", database_mode: "current" }],
} as unknown as DbClient;
const subsiteDatabase = { query: async () => [] } as unknown as DbClient;

vi.mock("../../../src/lib/database/db.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/database/db.js")>()),
  getControlDb: async () => control,
}));
vi.mock("../../../src/lib/tenancy/connections.js", () => ({
  separateDatabaseForSite: async () => null,
  borrowSeparateDatabase: async () => null,
}));

const { getDb, runWithDatabase } = await import("../../../src/lib/database/db.js");
const { runWithSiteDatabase } = await import("../../../src/lib/tenancy/provision.js");

describe("runWithSiteDatabase", () => {
  it("reads a site without its own database from the installation database, even from another site's own database", async () => {
    const used = await runWithDatabase(subsiteDatabase, () => runWithSiteDatabase("root", async () => getDb()));
    expect(used).toBe(control);
  });

  it("leaves the caller's database in place afterwards", async () => {
    const after = await runWithDatabase(subsiteDatabase, async () => {
      await runWithSiteDatabase("root", async () => undefined);
      return getDb();
    });
    expect(after).toBe(subsiteDatabase);
  });
});
