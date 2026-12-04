// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const created = vi.hoisted(() => [] as Array<{ close: ReturnType<typeof vi.fn>; query: ReturnType<typeof vi.fn> }>);

vi.mock("../../../src/lib/database/db.js", () => ({
  getControlDb: async () => ({ query: async () => [] }),
  runWithDatabase: (_client: unknown, fn: () => unknown) => fn(),
  createDbClient: vi.fn(async () => {
    const client = {
      close: vi.fn(async () => undefined),
      query: vi.fn(async () => []),
      run: vi.fn(async () => undefined),
      execute: vi.fn(async () => 0),
      transaction: vi.fn(async () => undefined),
    };
    created.push(client);
    return client;
  }),
}));
vi.mock("../../../src/lib/security/secret-box.js", () => ({ decryptSecret: (value: string) => value }));

import { borrowSeparateDatabase, dropSeparateDatabasePool, sweepSeparateDatabasePools } from "../../../src/lib/tenancy/connections.js";

const row = (updatedAt: string, overrides: { id?: string; password?: string; database?: string } = {}) => ({
  id: overrides.id ?? "db1", tenant_id: "t", site_id: "s", mode: "separate", status: "ready", driver: "postgres",
  host: "db.example", port: 5432, database_name: overrides.database ?? "site", username: "u",
  password_ciphertext: overrides.password ?? "p", updated_at: updatedAt,
});

beforeEach(async () => {
  for (const id of ["db1", "db2", "db3"]) await dropSeparateDatabasePool(id);
  created.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("separate database pools", () => {
  it("opens one pool for concurrent first requests", async () => {
    const [a, b] = await Promise.all([borrowSeparateDatabase(row("v1")), borrowSeparateDatabase(row("v1"))]);
    expect(a).toBe(b);
    expect(created).toHaveLength(1);
  });

  it("closes a replaced pool once it is idle, not while it is used", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const old = await borrowSeparateDatabase(row("v1"));
    await borrowSeparateDatabase(row("v2", { password: "rotated" }));
    expect(created).toHaveLength(2);

    vi.setSystemTime(Date.now() + 30_000);
    await old!.query("SELECT 1");
    vi.setSystemTime(Date.now() + 30_000);
    sweepSeparateDatabasePools();
    expect(created[0]!.close).not.toHaveBeenCalled();

    vi.setSystemTime(Date.now() + 61_000);
    sweepSeparateDatabasePools();
    await Promise.resolve();
    await Promise.resolve();
    expect(created[0]!.close).toHaveBeenCalled();
    expect(created[1]!.close).not.toHaveBeenCalled();
  });

  it("closes any pool left unused for half an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await borrowSeparateDatabase(row("v1"));
    vi.setSystemTime(Date.now() + 31 * 60_000);
    sweepSeparateDatabasePools();
    await Promise.resolve();
    await Promise.resolve();
    expect(created[0]!.close).toHaveBeenCalled();
    await borrowSeparateDatabase(row("v1"));
    expect(created).toHaveLength(2);
  });

  it("shares one pool between rows that name the same database and credentials", async () => {
    const clients = await Promise.all(["db1", "db2", "db3"].map((id) => borrowSeparateDatabase(row("v1", { id }))));
    expect(new Set(clients).size).toBe(1);
    expect(created).toHaveLength(1);
  });

  it("keeps separate pools for a different database or password", async () => {
    await borrowSeparateDatabase(row("v1", { id: "db1" }));
    await borrowSeparateDatabase(row("v1", { id: "db2", database: "other" }));
    await borrowSeparateDatabase(row("v1", { id: "db3", password: "different" }));
    expect(created).toHaveLength(3);
  });

  it("reuses the pool when a row changes without changing its connection", async () => {
    const before = await borrowSeparateDatabase(row("v1"));
    const after = await borrowSeparateDatabase(row("v2"));
    expect(after).toBe(before);
    expect(created).toHaveLength(1);
  });

  it("keeps a shared pool open for other rows when one row is dropped", async () => {
    await borrowSeparateDatabase(row("v1", { id: "db1" }));
    await borrowSeparateDatabase(row("v1", { id: "db2" }));
    await dropSeparateDatabasePool("db1");
    expect(created[0]!.close).not.toHaveBeenCalled();

    await dropSeparateDatabasePool("db2");
    expect(created[0]!.close).toHaveBeenCalled();
  });

  it("does not mark a pool replaced while another row still uses it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await borrowSeparateDatabase(row("v1", { id: "db1" }));
    await borrowSeparateDatabase(row("v1", { id: "db2" }));
    await borrowSeparateDatabase(row("v2", { id: "db1", password: "rotated" }));
    expect(created).toHaveLength(2);

    vi.setSystemTime(Date.now() + 2 * 60_000);
    sweepSeparateDatabasePools();
    await Promise.resolve();
    await Promise.resolve();
    expect(created[0]!.close).not.toHaveBeenCalled();
  });
});
