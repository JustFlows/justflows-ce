// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import {
  installedEnvContents,
  installedEnvFile,
  operatorAppSecret,
  preservedEnvLines,
  type InstallConfig,
} from "../../../src/lib/installation/install-state.js";

const config: InstallConfig = {
  dbDriver: "mysql",
  dbHost: "localhost",
  dbPort: 3306,
  dbName: "justflows",
  dbUser: "db_user",
  dbPassword: "db-secret",
  databaseUrl: "mysql://db_user:db-secret@localhost:3306/justflows",
  appUrl: "https://example.com",
  appSecret: "a".repeat(48),
  siteId: "site-1",
  installedAt: "2026-08-27T00:00:00.000Z",
  version: "0.1.5",
};

describe("installedEnvContents", () => {
  it("writes cache fully disabled on a fresh install", () => {
    const env = installedEnvContents(config);
    expect(env).toMatch(/^CACHE_ENABLED=0$/m);
    expect(env).toMatch(/^DATABASE_DRIVER=mysql$/m);
    expect(env).toMatch(/^CACHE_REVALIDATE_ENABLED=0$/m);
    expect(env).toMatch(/^JF_BROWSER_CACHE_ENABLED=0$/m);
    expect(env).toMatch(/^JF_GZIP_ENABLED=0$/m);
    expect(env).not.toMatch(/^CACHE_ENABLED=1$/m);
    expect(env).not.toMatch(/^JF_BROWSER_CACHE_ENABLED=1$/m);
    expect(env).not.toMatch(/^JF_GZIP_ENABLED=1$/m);
  });
});

describe("installedEnvFile", () => {
  const before = [
    "# set up by the operator before running the wizard",
    "HOSTNAME=127.0.0.1",
    "export JF_LITESPEED=1",
    "TRUST_PROXY=loopback",
    "APP_URL=http://old.example",
    "APP_SECRET=change-me-to-a-long-random-string-at-least-32-characters",
    "DB_PASSWORD=old-password",
    "SMTP_HOST=mail.example.com\r",
    "# JF_LSCACHE_ENABLED=1",
    "HOSTNAME=0.0.0.0",
    "not an assignment",
    "",
  ].join("\n");

  it("keeps operator settings the wizard does not write", () => {
    const env = installedEnvFile(config, before);
    expect(env).toMatch(/^HOSTNAME=127\.0\.0\.1$/m);
    expect(env).toMatch(/^export JF_LITESPEED=1$/m);
    expect(env).toMatch(/^TRUST_PROXY=loopback$/m);
    expect(env).toMatch(/^SMTP_HOST=mail\.example\.com$/m);
    expect(env).toContain("# Kept from the .env that existed before setup");
  });

  it("lets the wizard's own values win and writes each key once", () => {
    const env = installedEnvFile(config, before);
    expect(env.match(/^APP_URL=/gm)).toHaveLength(1);
    expect(env).toMatch(/^APP_URL=https:\/\/example\.com$/m);
    expect(env).toMatch(new RegExp(`^APP_SECRET=${"a".repeat(48)}$`, "m"));
    expect(env).not.toContain("old-password");
    expect(env).not.toContain("change-me");
    expect(env.match(/^HOSTNAME=/gm)).toHaveLength(1);
    expect(env).not.toContain("HOSTNAME=0.0.0.0");
  });

  it("drops comments and lines that are not assignments", () => {
    const kept = preservedEnvLines(before, installedEnvContents(config));
    expect(kept).toEqual([
      "HOSTNAME=127.0.0.1",
      "export JF_LITESPEED=1",
      "TRUST_PROXY=loopback",
      "SMTP_HOST=mail.example.com",
    ]);
  });

  it("writes only the wizard body when there was no .env", () => {
    expect(installedEnvFile(config, "")).toBe(installedEnvContents(config));
  });
});

describe("operatorAppSecret", () => {
  it("keeps a secret the environment already sets", () => {
    const secret = "k".repeat(40);
    expect(operatorAppSecret({ APP_SECRET: secret })).toBe(secret);
    expect(operatorAppSecret({ APP_SECRET: `  ${secret}  ` })).toBe(secret);
  });

  it("generates instead when the secret is missing or too short", () => {
    expect(operatorAppSecret({})).toBeNull();
    expect(operatorAppSecret({ APP_SECRET: "" })).toBeNull();
    expect(operatorAppSecret({ APP_SECRET: "short-secret" })).toBeNull();
  });

  it("never reuses the example placeholders", () => {
    expect(operatorAppSecret({ APP_SECRET: "change-me-to-a-long-random-string-at-least-32-characters" })).toBeNull();
    expect(operatorAppSecret({ APP_SECRET: "replace-this-with-a-long-random-string" })).toBeNull();
  });
});
