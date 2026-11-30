// SPDX-License-Identifier: MIT

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../src/lib/database/db.js";
import { runAllMigrations, type DbDriver } from "../../../src/lib/database/run-migrations.js";

const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; key: string; values: Record<string, string> }>, ok: true }));
vi.mock("../../../src/lib/email/mail.js", () => ({
  sendTemplateMail: async (input: { to: string; key: string; values: Record<string, string> }) => {
    mail.sent.push(input);
    return mail.ok ? { ok: true } : { ok: false, error: "SMTP down" };
  },
}));

process.env.APP_SECRET ||= "integration-test-secret-of-at-least-32-chars";
const { confirmPendingSignup, findPendingSignup, purgeExpiredPendingSignups, startPendingSignup } =
  await import("../../../src/lib/tenancy/pending-signups.js");

/**
 * Public signup with email verification on a real database: nothing is
 * created until the mailed link is confirmed, the address is held meanwhile,
 * and an unconfirmed signup is deleted when its link expires.
 *
 *   PENDING_SIGNUPS_TEST_DATABASE=1 DB_NAME=pending_signups_test DB_DRIVER=postgres|mysql|mariadb \
 *   DB_HOST=… DB_PORT=… DB_USER=… DB_PASSWORD=… \
 *   pnpm vitest run tests/integration/database/pending-signups-db.integration.test.ts
 */
const enabled = process.env.PENDING_SIGNUPS_TEST_DATABASE === "1" && process.env.DB_NAME === "pending_signups_test";

describe.skipIf(!enabled)("pending signups on a real database", () => {
  const request = (over: Partial<Parameters<typeof startPendingSignup>[0]> = {}) => ({
    email: "Ada@Example.com",
    password: "a-long-enough-password",
    displayName: "Ada Lovelace",
    siteName: "Ada's site",
    slug: "ada",
    hostname: "ada.example.test",
    siteUrl: "https://ada.example.test",
    username: "ada",
    ...over,
  });
  const options = { hours: 24, verifyBaseUrl: "https://platform.example.test/api/signup/verify" };
  const tokenOf = (index = -1) => new URL(mail.sent.at(index)!.values.action_url!).searchParams.get("token")!;

  beforeAll(async () => {
    const db = await getDb();
    await runAllMigrations(db, process.env.DB_DRIVER as DbDriver);
    const tenantId = randomUUID();
    await db.run("INSERT INTO tenants (id, slug, name, status) VALUES (?, 'signup-root', 'Root', 'active')", [tenantId]);
    await db.run(
      "INSERT INTO sites (id, tenant_id, name, url, status, created_at) VALUES (?, ?, 'Root', 'https://platform.example.test', 'active', ?)",
      [randomUUID(), tenantId, "2020-01-01 00:00:00"],
    );
    await db.run("DELETE FROM platform_settings WHERE setting_key = 'saas'");
    await db.run(
      "INSERT INTO platform_settings (setting_key, value) VALUES ('saas', ?)",
      [JSON.stringify({ signupEnabled: true, baseDomain: "example.test", signupVerifyEmail: true, signupVerifyHours: 24 })],
    );
  }, 180_000);

  afterAll(async () => {
    await (await getDb()).close();
  });

  beforeEach(async () => {
    mail.sent.length = 0;
    mail.ok = true;
    await (await getDb()).run("DELETE FROM pending_signups");
  });

  it("creates nothing until the link is confirmed, then creates the workspace once", async () => {
    const db = await getDb();
    const started = await startPendingSignup(request(), options);
    expect(started.ok).toBe(true);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: "ada@example.com", key: "core.signup-verify" });
    expect(mail.sent[0]!.values.action_url).toMatch(/^https:\/\/platform\.example\.test\/api\/signup\/verify\?token=[A-Za-z0-9_-]{43}$/);
    expect(await db.query("SELECT id FROM site_domains WHERE hostname = 'ada.example.test'")).toHaveLength(0);

    const stored = await db.query<{ token_hash: string; password_hash: string }>("SELECT token_hash, password_hash FROM pending_signups");
    expect(stored[0]!.token_hash).not.toBe(tokenOf());
    expect(stored[0]!.password_hash).not.toContain("a-long-enough-password");

    expect(await findPendingSignup(tokenOf())).toEqual({ siteName: "Ada's site", hostname: "ada.example.test", email: "ada@example.com" });
    const [first, second] = await Promise.all([confirmPendingSignup(tokenOf()), confirmPendingSignup(tokenOf())]);
    const results = [first, second].sort((a, b) => Number(b.ok) - Number(a.ok));
    expect(results[0]).toMatchObject({ ok: true, hostname: "ada.example.test", adminUrl: "https://ada.example.test/admin" });
    expect(results[1]).toMatchObject({ ok: false, status: 410 });
    expect(await db.query("SELECT id FROM site_domains WHERE hostname = 'ada.example.test'")).toHaveLength(1);
    const owner = await db.query<{ email: string }>(
      "SELECT u.email FROM users u INNER JOIN site_domains d ON d.site_id = u.site_id WHERE d.hostname = 'ada.example.test' AND u.role = 'administrator'",
    );
    expect(owner.map((row) => row.email)).toEqual(["ada@example.com"]);
    expect(await db.query("SELECT id FROM pending_signups")).toHaveLength(0);
    expect(await confirmPendingSignup(tokenOf())).toMatchObject({ ok: false, status: 410 });
  });

  it("holds the address for the pending signup and lets the same person sign up again", async () => {
    expect((await startPendingSignup(request({ email: "grace@example.com", slug: "held", hostname: "held.example.test", siteUrl: "https://held.example.test" }), options)).ok).toBe(true);
    const firstLink = tokenOf();
    const other = await startPendingSignup(request({ email: "linus@example.com", slug: "held", hostname: "held.example.test", siteUrl: "https://held.example.test" }), options);
    expect(other).toMatchObject({ ok: false, status: 409 });
    const again = await startPendingSignup(request({ email: "grace@example.com", slug: "held", hostname: "held.example.test", siteUrl: "https://held.example.test" }), options);
    expect(again.ok).toBe(true);
    /** Only the newest link works. */
    expect(await findPendingSignup(firstLink)).toBeNull();
    expect(await findPendingSignup(tokenOf())).not.toBeNull();
  });

  it("deletes an unconfirmed signup when its link expires and frees the address", async () => {
    const db = await getDb();
    expect((await startPendingSignup(request({ email: "old@example.com", slug: "late", hostname: "late.example.test", siteUrl: "https://late.example.test" }), options)).ok).toBe(true);
    const token = tokenOf();
    await db.run("UPDATE pending_signups SET expires_at = ? WHERE email = 'old@example.com'", ["2020-01-01 00:00:00"]);
    expect(await findPendingSignup(token)).toBeNull();
    expect(await confirmPendingSignup(token)).toMatchObject({ ok: false, status: 410 });
    expect(await purgeExpiredPendingSignups()).toMatchObject({ success: true, message: "Removed 1 unconfirmed signups" });
    expect(await db.query("SELECT id FROM pending_signups")).toHaveLength(0);
    expect((await startPendingSignup(request({ email: "new@example.com", slug: "late", hostname: "late.example.test", siteUrl: "https://late.example.test" }), options)).ok).toBe(true);
  });

  it("stores nothing when the email cannot be sent, and refuses a link that is not one of ours", async () => {
    mail.ok = false;
    expect(await startPendingSignup(request({ email: "x@example.com", slug: "nomail", hostname: "nomail.example.test", siteUrl: "https://nomail.example.test" }), options)).toMatchObject({ ok: false, status: 503 });
    expect(await (await getDb()).query("SELECT id FROM pending_signups")).toHaveLength(0);
    expect(await findPendingSignup("not-a-token")).toBeNull();
    expect(await confirmPendingSignup(undefined)).toMatchObject({ ok: false, status: 410 });
  });

  it("refuses an address that already has a site", async () => {
    expect(await startPendingSignup(request({ email: "late@example.com" }), options)).toMatchObject({ ok: false, status: 409 });
  });
});
