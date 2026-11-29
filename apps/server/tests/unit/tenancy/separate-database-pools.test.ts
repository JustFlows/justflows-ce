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

const row = (updatedAt: string) => ({
  id: "db1", tenant_id: "t", site_id: "s", mode: "separate", status: "ready", driver: "postgres",
  host: "db.example", port: 5432, database_name: "site", username: "u", password_ciphertext: "p", updated_at: updatedAt,
});

beforeEach(async () => {
  created.length = 0;
  await dropSeparateDatabasePool("db1");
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
    await borrowSeparateDatabase(row("v2"));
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
});
