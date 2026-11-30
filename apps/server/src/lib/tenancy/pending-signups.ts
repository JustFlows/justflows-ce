// SPDX-License-Identifier: MIT

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { JobResult } from "@justflows/jobs";
import { hashPassword } from "../auth/password.js";
import { getControlDb } from "../database/db.js";
import { sqlTimestamp } from "../database/sql-time.js";
import { sendTemplateMail } from "../email/mail.js";
import { registerCoreJob } from "../jobs/core-jobs.js";
import { createWorkspace, type ProvisionResult } from "./provision.js";
import { readSaasSettings, readSignupDatabaseTarget } from "./saas-settings.js";
import { rootAccountExists } from "./workspace-owner.js";

/**
 * Public signup with a verified email address.
 *
 * With "Send a verification email" on (Platform → Public signup), a signup is
 * stored in `pending_signups` and the visitor is mailed a link. The workspace
 * is created only when that link is confirmed, so a mistyped address never
 * gets a site its owner cannot sign in to. A pending signup holds its site
 * address until it expires; then {@link purgeExpiredPendingSignups} deletes it.
 *
 * The link's token is stored only as a SHA-256 hash and the password only as
 * the same hash a user account stores.
 */

export interface PendingSignupRequest {
  email: string;
  password: string;
  displayName: string;
  siteName: string;
  slug: string;
  hostname: string;
  siteUrl: string;
  username: string;
}

export type PendingSignupResult =
  | { ok: true; expiresAt: string }
  | { ok: false; status: number; error: string; code?: string };

interface PendingSignupRow {
  id: string;
  token_hash: string;
  email: string;
  display_name: string;
  site_name: string;
  slug: string;
  hostname: string;
  site_url: string;
  username: string;
  password_hash: string;
  expires_at: string | Date;
  created_at: string | Date;
}

/** A pending signup as the confirmation page shows it. */
export interface PendingSignupSummary {
  siteName: string;
  hostname: string;
  email: string;
}

const HOSTNAME_TAKEN = "That hostname is already in use.";
const OWNER_TAKEN = "An account with this email already exists. Sign in to manage your sites.";

function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Tokens are 32 random bytes in base64url: anything else is not a link we sent. */
function wellFormedToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

function hoursLabel(hours: number): string {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return days === 1 ? "24 hours" : `${days} days`;
  }
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/**
 * Store a signup and mail its confirmation link. `verifyBaseUrl` is the
 * address of the confirmation page on this installation; the token is added
 * as `?token=`.
 */
export async function startPendingSignup(
  request: PendingSignupRequest,
  options: { hours: number; verifyBaseUrl: string },
): Promise<PendingSignupResult> {
  const db = await getControlDb();
  const stamp = sqlTimestamp();
  const email = request.email.trim().toLowerCase();
  const hostname = request.hostname.trim().toLowerCase();
  await db.run("DELETE FROM pending_signups WHERE expires_at <= ?", [stamp]);

  const taken = await db.query<{ id: string }>("SELECT id FROM site_domains WHERE hostname = ? LIMIT 1", [hostname]);
  if (taken[0]) return { ok: false, status: 409, error: HOSTNAME_TAKEN };
  /** Someone else's unconfirmed signup holds the address until it expires. */
  const held = await db.query<{ id: string }>(
    "SELECT id FROM pending_signups WHERE hostname = ? AND email <> ? LIMIT 1",
    [hostname, email],
  );
  if (held[0]) return { ok: false, status: 409, error: HOSTNAME_TAKEN };
  if (await rootAccountExists(db, email)) return { ok: false, status: 409, error: OWNER_TAKEN, code: "email_taken" };

  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + options.hours * 3_600_000);
  const id = randomUUID();
  /** Signing up again replaces this address's earlier, unconfirmed signup: only the newest link works. */
  await db.run("DELETE FROM pending_signups WHERE email = ?", [email]);
  await db.run(
    `INSERT INTO pending_signups (id, token_hash, email, display_name, site_name, slug, hostname, site_url, username, password_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tokenHash(token),
      email,
      request.displayName,
      request.siteName,
      request.slug,
      hostname,
      request.siteUrl,
      request.username,
      await hashPassword(request.password),
      sqlTimestamp(expires),
      stamp,
    ],
  );

  const link = new URL(options.verifyBaseUrl);
  link.searchParams.set("token", token);
  const sent = await sendTemplateMail({
    to: email,
    key: "core.signup-verify",
    values: {
      display_name: request.displayName,
      new_site_name: request.siteName,
      new_site_address: hostname,
      action_url: link.toString(),
      expiration: hoursLabel(options.hours),
    },
  });
  if (!sent.ok) {
    await db.run("DELETE FROM pending_signups WHERE id = ?", [id]);
    console.error("[justflows] Signup verification email could not be sent:", sent.error);
    return { ok: false, status: 503, error: "The verification email could not be sent. Try again later." };
  }
  return { ok: true, expiresAt: expires.toISOString() };
}

async function readPending(token: unknown): Promise<PendingSignupRow | null> {
  if (!wellFormedToken(token)) return null;
  const db = await getControlDb();
  const rows = await db.query<PendingSignupRow>(
    "SELECT * FROM pending_signups WHERE token_hash = ? AND expires_at > ? LIMIT 1",
    [tokenHash(token), sqlTimestamp()],
  );
  return rows[0] ?? null;
}

/** The signup a link belongs to, or null when the link is unknown, used or expired. */
export async function findPendingSignup(token: unknown): Promise<PendingSignupSummary | null> {
  const row = await readPending(token);
  return row ? { siteName: row.site_name, hostname: row.hostname, email: row.email } : null;
}

export type ConfirmSignupResult =
  | { ok: true; url: string; adminUrl: string; hostname: string }
  | { ok: false; status: number; error: string; code?: string };

/**
 * Confirm a signup and create its workspace. The pending row is claimed with
 * one DELETE, so a link confirmed twice at once creates one site. When the
 * workspace cannot be created for a passing reason (the database, a separate
 * signup database), the row is put back so the same link works again.
 */
export async function confirmPendingSignup(token: unknown): Promise<ConfirmSignupResult> {
  const row = await readPending(token);
  const gone = { ok: false as const, status: 410, error: "This link was already used or has expired." };
  if (!row) return gone;
  const db = await getControlDb();
  const claimed = await db.execute("DELETE FROM pending_signups WHERE id = ?", [row.id]);
  if (claimed !== 1) return gone;

  const restore = async () => {
    await db.run(
      `INSERT INTO pending_signups (id, token_hash, email, display_name, site_name, slug, hostname, site_url, username, password_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.token_hash, row.email, row.display_name, row.site_name, row.slug, row.hostname, row.site_url,
        row.username, row.password_hash, sqlTimestamp(new Date(row.expires_at)), sqlTimestamp(new Date(row.created_at)),
      ],
    ).catch(() => undefined);
  };

  const settingsRows = await db.query<{ value: unknown }>("SELECT value FROM platform_settings WHERE setting_key = 'saas' LIMIT 1");
  const settings = readSaasSettings(settingsRows[0]?.value);
  if (!settings?.signupEnabled) {
    await restore();
    return { ok: false, status: 403, error: "Public signup is turned off." };
  }
  const signupDatabase = settings.signupDatabaseMode === "separate" ? readSignupDatabaseTarget(settingsRows[0]?.value) : null;
  if (settings.signupDatabaseMode === "separate" && !signupDatabase) {
    await restore();
    return { ok: false, status: 503, error: "The operator has not configured the signup database." };
  }

  let result: ProvisionResult;
  try {
    result = await createWorkspace({
      name: row.site_name,
      slug: row.slug,
      userMode: "isolated",
      databaseMode: signupDatabase ? "separate" : "current",
      database: signupDatabase ?? undefined,
      siteName: row.site_name,
      hostname: row.hostname,
      siteUrl: row.site_url,
      admin: { email: row.email, username: row.username, displayName: row.display_name, passwordHash: row.password_hash },
      actorId: null,
      platformOperator: false,
      requireNewOwner: true,
    });
  } catch (err) {
    await restore();
    throw err;
  }
  if (!result.ok) {
    /** A taken address or email will not change; anything else may, so the link stays usable. */
    if (result.status >= 500) await restore();
    return { ok: false, status: result.status, error: result.error, ...(result.code ? { code: result.code } : {}) };
  }
  return { ok: true, hostname: result.hostname, url: row.site_url, adminUrl: `${row.site_url}/admin` };
}

/** Deletes signups whose link has expired, freeing their site address. */
export async function purgeExpiredPendingSignups(): Promise<JobResult> {
  try {
    const db = await getControlDb();
    const removed = await db.execute("DELETE FROM pending_signups WHERE expires_at <= ?", [sqlTimestamp()]);
    return { success: true, message: `Removed ${removed} unconfirmed signups` };
  } catch (err) {
    console.error("[justflows] Unconfirmed-signup cleanup failed:", err);
    return { success: false, message: "Unconfirmed-signup cleanup failed" };
  }
}

/** Removes unconfirmed signups once their link has expired. Runs after boot and every hour. */
export function startPendingSignupPurgeJob(): void {
  registerCoreJob(
    { name: "tenancy.purge-pending-signups", schedule: "17 * * * *", handler: purgeExpiredPendingSignups },
    { runAfterMs: 0 },
  );
}
