// SPDX-License-Identifier: MIT

import { defaultSignupEmailPolicy, SignupEmailPolicySchema, type SignupEmailPolicy } from "../security/signup-email-policy.js";
import { validateDatabaseTarget, type DatabaseTarget } from "./choice.js";
import { decryptSecret, encryptSecret } from "../security/secret-box.js";

export interface SignupDatabasePublic {
  host: string;
  port: number;
  database: string;
  username: string;
  passwordSet: boolean;
}

export interface SaasSettings {
  signupEmailPolicy: SignupEmailPolicy;
  signupEnabled: boolean;
  signupDatabaseMode: "current" | "separate";
  baseDomain: string;
  signupDatabase: SignupDatabasePublic | null;
  /** Days a website stays marked deleted before it is removed. 0 disables the job. */
  purgeAfterDays: number;
  /**
   * Public signup mails a link first and creates the workspace only when the
   * link is confirmed, so a mistyped address never gets a site it cannot
   * sign in to.
   */
  signupVerifyEmail: boolean;
  /** Hours a verification link stays valid. An unconfirmed signup is deleted after that. */
  signupVerifyHours: number;
  /**
   * The page the verification email links to, such as a marketing site's
   * `https://example.com/signup/verify`, which confirms through this API.
   * Empty: this installation's own page (`/api/signup/verify`).
   */
  signupVerifyUrl: string;
}

export interface SignupDatabaseInput {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
}

interface StoredSignupDatabase {
  host: string;
  port: number;
  database: string;
  username: string;
  passwordCiphertext: string;
}

interface StoredSaasSettings {
  signupEmailPolicy: SignupEmailPolicy;
  signupEnabled: boolean;
  signupDatabaseMode: "current" | "separate";
  baseDomain: string;
  signupDatabase?: StoredSignupDatabase;
  purgeAfterDays: number;
  signupVerifyEmail: boolean;
  signupVerifyHours: number;
  signupVerifyUrl: string;
}

/**
 * A confirmation page address: an absolute https URL (http only for
 * localhost) without credentials or a fragment. Anything else is dropped,
 * so the email never links somewhere unexpected.
 */
export function normalizeSignupVerifyUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (url.username || url.password || url.hash) return null;
  return url.toString();
}

/** The confirmation page to store: the new address, or the stored one when none was sent. Null when the new one is invalid. */
function nextSignupVerifyUrl(next: string | undefined, stored: string | undefined): string | null {
  if (next === undefined) return stored ?? "";
  return normalizeSignupVerifyUrl(next);
}

/** 1 hour to 7 days; 24 hours when unset. */
export function clampSignupVerifyHours(value: unknown, fallback = 24): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 168) return fallback;
  return parsed;
}

/** 0 keeps a deleted website until an operator removes it. */
export function clampPurgeAfterDays(value: unknown, fallback = 30): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 3650) return fallback;
  return parsed;
}

/**
 * `postgres.js` JSON-encodes a value bound next to `::jsonb`. A value that is
 * already `JSON.stringify`'d is stored as a JSON string, and the platform page
 * then finds no `signupEnabled` field. Accept that stored string, and a real
 * object, as the same settings.
 */
export async function platformBaseDomain(): Promise<string> {
  try {
    const { getControlDb } = await import("../database/db.js");
    const db = await getControlDb();
    const rows = await db.query<{ value: unknown }>("SELECT value FROM platform_settings WHERE setting_key = 'saas' LIMIT 1");
    return readSaasSettings(rows[0]?.value)?.baseDomain ?? "";
  } catch {
    return "";
  }
}

export function readSaasSettings(value: unknown): SaasSettings | null {
  const stored = parseStored(value);
  if (!stored) return null;
  return {
    signupEmailPolicy: stored.signupEmailPolicy,
    signupEnabled: stored.signupEnabled,
    signupDatabaseMode: stored.signupDatabaseMode,
    baseDomain: stored.baseDomain,
    signupDatabase: stored.signupDatabase
      ? {
          host: stored.signupDatabase.host,
          port: stored.signupDatabase.port,
          database: stored.signupDatabase.database,
          username: stored.signupDatabase.username,
          passwordSet: stored.signupDatabase.passwordCiphertext.length > 0,
        }
      : null,
    purgeAfterDays: clampPurgeAfterDays(stored.purgeAfterDays),
    signupVerifyEmail: stored.signupVerifyEmail,
    signupVerifyHours: stored.signupVerifyHours,
    signupVerifyUrl: stored.signupVerifyUrl,
  };
}

/** Connection used by public signup. Null when signup stays on this installation's database. */
export function readSignupDatabaseTarget(value: unknown): DatabaseTarget | null {
  const stored = parseStored(value);
  if (!stored || stored.signupDatabaseMode !== "separate" || !stored.signupDatabase) return null;
  const password = decryptSecret(stored.signupDatabase.passwordCiphertext);
  if (!password) return null;
  return {
    host: stored.signupDatabase.host,
    port: stored.signupDatabase.port,
    database: stored.signupDatabase.database,
    username: stored.signupDatabase.username,
    password,
  };
}

export function buildSaasSettings(
  previous: unknown,
  input: {
    signupEnabled: boolean;
    /** Left out, the stored mode stays. */
    signupDatabaseMode?: "current" | "separate" | undefined;
    baseDomain: string;
    database?: SignupDatabaseInput | null;
    signupEmailPolicy?: SignupEmailPolicy;
    /** Left out, the stored choice stays. */
    signupVerifyEmail?: boolean;
    signupVerifyHours?: number;
    signupVerifyUrl?: string;
  },
): { ok: true; stored: StoredSaasSettings } | { ok: false; error: string } {
  const prior = parseStored(previous);
  const verifyUrl = nextSignupVerifyUrl(input.signupVerifyUrl, prior?.signupVerifyUrl);
  if (verifyUrl === null) {
    return { ok: false, error: "Confirmation page must be an https address, such as https://example.com/signup/verify." };
  }
  const verification = {
    signupVerifyEmail: input.signupVerifyEmail ?? prior?.signupVerifyEmail ?? false,
    signupVerifyHours: clampSignupVerifyHours(input.signupVerifyHours ?? prior?.signupVerifyHours),
    signupVerifyUrl: verifyUrl,
  };
  const priorDatabase = prior?.signupDatabase;
  const signupDatabaseMode = input.signupDatabaseMode ?? prior?.signupDatabaseMode ?? "current";
  if (signupDatabaseMode === "current") {
    return {
      ok: true,
      stored: {
        signupEmailPolicy: input.signupEmailPolicy ?? prior?.signupEmailPolicy ?? defaultSignupEmailPolicy(),
        signupEnabled: input.signupEnabled,
        signupDatabaseMode: "current",
        baseDomain: input.baseDomain,
        ...(priorDatabase ? { signupDatabase: priorDatabase } : {}),
        purgeAfterDays: clampPurgeAfterDays(prior?.purgeAfterDays),
        ...verification,
      },
    };
  }

  const database = input.database;
  const host = database?.host?.trim() ?? priorDatabase?.host ?? "";
  const port = database?.port ?? priorDatabase?.port ?? 0;
  const name = database?.database?.trim() ?? priorDatabase?.database ?? "";
  const username = database?.username?.trim() ?? priorDatabase?.username ?? "";
  const password = database?.password ?? "";
  const passwordCiphertext = password
    ? encryptSecret(password)
    : (priorDatabase?.passwordCiphertext ?? "");
  const problem = validateDatabaseTarget({ host, port, database: name, username, password: password || "kept" });
  if (problem) return { ok: false, error: problem };
  if (!passwordCiphertext) return { ok: false, error: "Database password is required." };
  return {
    ok: true,
    stored: {
      signupEmailPolicy: input.signupEmailPolicy ?? prior?.signupEmailPolicy ?? defaultSignupEmailPolicy(),
      signupEnabled: input.signupEnabled,
      signupDatabaseMode: "separate",
      baseDomain: input.baseDomain,
      signupDatabase: { host, port, database: name, username, passwordCiphertext },
      purgeAfterDays: clampPurgeAfterDays(prior?.purgeAfterDays),
      ...verification,
    },
  };
}

/** Change only how long a deleted website is kept. Signup settings stay as they are. */
export function withPurgeAfterDays(previous: unknown, days: number): StoredSaasSettings {
  const prior = parseStored(previous);
  return {
    signupEmailPolicy: prior?.signupEmailPolicy ?? defaultSignupEmailPolicy(),
    signupEnabled: prior?.signupEnabled === true,
    signupDatabaseMode: prior?.signupDatabaseMode === "separate" ? "separate" : "current",
    baseDomain: prior?.baseDomain ?? "",
    ...(prior?.signupDatabase ? { signupDatabase: prior.signupDatabase } : {}),
    purgeAfterDays: clampPurgeAfterDays(days, 30),
    signupVerifyEmail: prior?.signupVerifyEmail === true,
    signupVerifyHours: clampSignupVerifyHours(prior?.signupVerifyHours),
    signupVerifyUrl: prior?.signupVerifyUrl ?? "",
  };
}

function parseStored(value: unknown): StoredSaasSettings | null {
  let raw = value;
  for (let depth = 0; depth < 2 && typeof raw === "string"; depth += 1) {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as {
    signupEmailPolicy?: unknown;
    signupEnabled?: unknown;
    signupDatabaseMode?: unknown;
    baseDomain?: unknown;
    signupDatabase?: unknown;
    purgeAfterDays?: unknown;
    signupVerifyEmail?: unknown;
    signupVerifyHours?: unknown;
    signupVerifyUrl?: unknown;
  };
  return {
    signupEmailPolicy: SignupEmailPolicySchema.parse(record.signupEmailPolicy ?? defaultSignupEmailPolicy()),
    signupEnabled: record.signupEnabled === true,
    signupDatabaseMode: record.signupDatabaseMode === "separate" ? "separate" : "current",
    baseDomain: typeof record.baseDomain === "string" ? record.baseDomain : "",
    signupDatabase: parseDatabase(record.signupDatabase),
    purgeAfterDays: clampPurgeAfterDays(record.purgeAfterDays),
    signupVerifyEmail: record.signupVerifyEmail === true,
    signupVerifyHours: clampSignupVerifyHours(record.signupVerifyHours),
    signupVerifyUrl: normalizeSignupVerifyUrl(record.signupVerifyUrl) ?? "",
  };
}

function parseDatabase(value: unknown): StoredSignupDatabase | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as {
    host?: unknown;
    port?: unknown;
    database?: unknown;
    username?: unknown;
    passwordCiphertext?: unknown;
  };
  const host = typeof record.host === "string" ? record.host : "";
  const database = typeof record.database === "string" ? record.database : "";
  const username = typeof record.username === "string" ? record.username : "";
  const port = typeof record.port === "number" ? record.port : Number(record.port);
  if (!host || !database || !username || !Number.isInteger(port)) return undefined;
  return {
    host,
    port,
    database,
    username,
    passwordCiphertext: typeof record.passwordCiphertext === "string" ? record.passwordCiphertext : "",
  };
}
