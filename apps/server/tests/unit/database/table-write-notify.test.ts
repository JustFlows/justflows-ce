// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

vi.mock("mysql2/promise", () => {
  const conn = {
    beginTransaction: async () => undefined,
    commit: async () => undefined,
    rollback: async () => undefined,
    release: () => undefined,
    execute: async () => [[], []],
    query: async () => [[], []],
  };
  return {
    createPool: () => ({
      execute: async () => [{ affectedRows: 1 }, []],
      query: async () => [[], []],
      getConnection: async () => conn,
      end: async () => undefined,
    }),
  };
});

import { createDbClient } from "../../../src/lib/database/db.js";
import { onTableWrite } from "../../../src/lib/database/table-writes.js";

describe("database client write notifications", () => {
  it("tells listeners about writes and finished transactions, not reads", async () => {
    const fn = vi.fn();
    onTableWrite(["site_domains"], fn);
    const db = await createDbClient({ driver: "mysql", host: "localhost", port: "3306", database: "jf", username: "u", password: "p" });

    await db.query("SELECT * FROM site_domains WHERE id = ?", ["x"]);
    expect(fn).not.toHaveBeenCalled();
    await db.run("UPDATE site_domains SET status = ? WHERE id = ?", ["active", "x"]);
    expect(fn).toHaveBeenCalledTimes(1);
    await db.execute("DELETE FROM site_domains WHERE id = ?", ["x"]);
    expect(fn).toHaveBeenCalledTimes(2);
    await db.transaction(async (tx) => tx.run("SELECT 1"));
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
