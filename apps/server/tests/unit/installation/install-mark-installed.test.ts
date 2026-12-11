// SPDX-License-Identifier: MIT
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/lib/cache/jf-cache.js", () => ({
  resetJfCache: vi.fn(),
  wipeCacheStorage: vi.fn(async () => undefined),
}));
vi.mock("../../../src/lib/installation/install-token.js", () => ({ clearInstallToken: vi.fn() }));

import { markInstalled, type InstallConfig } from "../../../src/lib/installation/install-state.js";

const config: InstallConfig = {
  dbDriver: "postgres",
  dbHost: "127.0.0.1",
  dbPort: 5432,
  dbName: "justflows",
  dbUser: "justflows",
  dbPassword: "db-secret",
  databaseUrl: "postgres://justflows:db-secret@127.0.0.1:5432/justflows",
  appUrl: "https://example.com",
  appSecret: "s".repeat(48),
  siteId: "site-1",
  installedAt: "2026-12-10T00:00:00.000Z",
  version: "1.3.0",
};

describe("markInstalled", () => {
  let root = "";
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "jf-mark-installed-"));
    process.env.JF_ROOT = root;
  });

  afterEach(async () => {
    process.env = { ...savedEnv };
    await fs.rm(root, { recursive: true, force: true });
  });

  /** The wizard used to replace .env wholesale, which dropped JF_LITESPEED and HOSTNAME on a LiteSpeed host. */
  it("keeps settings the operator wrote to .env before setup", async () => {
    await fs.writeFile(
      path.join(root, ".env"),
      ["HOSTNAME=127.0.0.1", "JF_LITESPEED=1", "APP_URL=http://203.0.113.5", ""].join("\n"),
    );

    await markInstalled(config);

    const env = await fs.readFile(path.join(root, ".env"), "utf-8");
    expect(env).toMatch(/^STATE=INSTALLED$/m);
    expect(env).toMatch(/^HOSTNAME=127\.0\.0\.1$/m);
    expect(env).toMatch(/^JF_LITESPEED=1$/m);
    expect(env).toMatch(/^APP_URL=https:\/\/example\.com$/m);
    expect(env).not.toContain("203.0.113.5");
  });

  it("writes a fresh .env when there was none", async () => {
    await markInstalled(config);

    const env = await fs.readFile(path.join(root, ".env"), "utf-8");
    expect(env).toMatch(/^STATE=INSTALLED$/m);
    expect(env).not.toContain("Kept from the .env");
    const mode = (await fs.stat(path.join(root, ".env"))).mode & 0o777;
    if (process.platform !== "win32") expect(mode).toBe(0o600);
  });
});
