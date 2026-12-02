// SPDX-License-Identifier: MIT

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getCommentSettings, type CaptchaProvider } from "../comments/comments-settings.js";
import { CAPTCHA_META, verifyCaptcha } from "../security/captcha.js";
import { consumeRateLimit } from "../security/rate-limit.js";

/**
 * Proof that a registration was started from the real form, not a script
 * posting the JSON API. The page embeds a signed token; each token works once.
 * A CAPTCHA configured under Settings → Discussion is required as well.
 */

export const REGISTRATION_CAPTCHA_ACTION = "justflows_register";

export const REGISTRATION_REFRESH =
  "Registration could not be completed. Refresh the page and try again.";

export const REGISTRATION_CAPTCHA = "The CAPTCHA check failed. Try again.";

const MAX_TOKEN_AGE_MS = 2 * 60 * 60 * 1000;

const TokenSchema = z
  .object({
    purpose: z.literal("register"),
    issuedAt: z.number().int().positive(),
  })
  .strict();

export interface RegistrationCaptchaChallenge {
  provider: Exclude<CaptchaProvider, "none">;
  siteKey: string;
  field: string;
  scriptSrc: string;
  widgetClass: string;
  action: string;
}

export interface RegistrationProof {
  formToken?: unknown;
  websiteUrl?: unknown;
  captchaToken?: unknown;
}

function signature(value: string): Buffer {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 32) throw new Error("Registration form token signing is unavailable");
  return createHmac("sha256", secret).update("justflows:registration-form-token:v1:").update(value).digest();
}

export function createRegistrationFormToken(now = Date.now()): string {
  const payload = TokenSchema.parse({ purpose: "register", issuedAt: now });
  const value = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${value}.${signature(value).toString("base64url")}`;
}

/** Returns the issue time, or null for a missing, forged, or expired token. */
export function verifyRegistrationFormToken(token: unknown, now = Date.now()): number | null {
  if (typeof token !== "string" || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  try {
    const expected = signature(parts[0]!);
    const supplied = Buffer.from(parts[1]!, "base64url");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null;
    const result = TokenSchema.safeParse(JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8")));
    if (!result.success) return null;
    return now - result.data.issuedAt <= MAX_TOKEN_AGE_MS ? result.data.issuedAt : null;
  } catch {
    return null;
  }
}

/**
 * Marks a verified token as spent. A second registration with the same token
 * is refused until the token would have expired anyway.
 */
export function spendRegistrationFormToken(token: string): boolean {
  if (verifyRegistrationFormToken(token) === null) return false;
  const hash = createHash("sha256").update(token).digest("hex");
  return consumeRateLimit(`register:form:${hash}`, 1, MAX_TOKEN_AGE_MS);
}

function honeypotFilled(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

/**
 * The Discussion CAPTCHA, when a provider, site key and secret are all set.
 * The secret stays on the server; callers render `scriptSrc` and `siteKey`.
 */
export async function registrationCaptchaPublic(): Promise<RegistrationCaptchaChallenge | null> {
  const settings = await getCommentSettings();
  if (settings.captchaProvider === "none" || !settings.captchaSiteKey || !settings.captchaSecretKey) return null;
  const meta = CAPTCHA_META[settings.captchaProvider];
  const scriptSrc =
    settings.captchaProvider === "recaptcha-v3"
      ? `${meta.scriptSrc}?render=${encodeURIComponent(settings.captchaSiteKey)}`
      : meta.scriptSrc;
  return {
    provider: settings.captchaProvider,
    siteKey: settings.captchaSiteKey,
    field: meta.field,
    scriptSrc,
    widgetClass: meta.widgetClass,
    action: REGISTRATION_CAPTCHA_ACTION,
  };
}

/**
 * Why this signup must be refused, or null when the form proof and CAPTCHA
 * (if configured) are acceptable. Does not spend the form token: call
 * {@link spendRegistrationFormToken} only once the account is about to be created,
 * so a taken email can be corrected without reloading.
 */
export async function registrationRejected(proof: RegistrationProof, ip: string): Promise<string | null> {
  if (honeypotFilled(proof.websiteUrl)) return REGISTRATION_REFRESH;
  if (verifyRegistrationFormToken(proof.formToken) === null) return REGISTRATION_REFRESH;
  const settings = await getCommentSettings();
  if (settings.captchaProvider === "none" || !settings.captchaSiteKey || !settings.captchaSecretKey) return null;
  const token = typeof proof.captchaToken === "string" ? proof.captchaToken.trim() : "";
  const ok = await verifyCaptcha(settings.captchaProvider, settings.captchaSecretKey, token, ip, {
    expectedAction: REGISTRATION_CAPTCHA_ACTION,
    scoreThreshold: settings.captchaScoreThreshold,
  });
  return ok ? null : REGISTRATION_CAPTCHA;
}
