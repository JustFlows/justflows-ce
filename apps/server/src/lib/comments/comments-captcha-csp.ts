// SPDX-License-Identifier: MIT

import { CAPTCHA_META } from "../security/captcha.js";
import { getSiteId } from "../settings/site-settings.js";
import { getCommentSettings, type CaptchaProvider } from "./comments-settings.js";

// The security-headers middleware runs on every public request, so the provider
// lookup is cached for a couple of seconds like the Google Tag id is.
//
// The provider is read from the `comments` settings, but it is shared: the Forms
// plugin reuses the same provider + keys. Widening the CSP whenever a provider is
// selected (regardless of which feature turns it on) therefore covers both.
const PROVIDER_TTL_MS = 2000;
const PROVIDER_CACHE_MAX = 5000;
/**
 * Keyed by site: on a network each site picks its own provider, and one site's
 * choice must never widen or narrow another site's policy.
 */
const providerCache = new Map<string, { at: number; value: Promise<CaptchaProvider> }>();

export async function getCaptchaProviderForCsp(): Promise<CaptchaProvider> {
  const siteId = await getSiteId();
  if (!siteId) return "none";
  const now = Date.now();
  const hit = providerCache.get(siteId);
  if (hit && now - hit.at < PROVIDER_TTL_MS) return hit.value;
  const value = getCommentSettings(siteId)
    .then((s) => s.captchaProvider)
    .catch(() => "none" as CaptchaProvider);
  providerCache.delete(siteId);
  providerCache.set(siteId, { at: now, value });
  if (providerCache.size > PROVIDER_CACHE_MAX) providerCache.delete(providerCache.keys().next().value!);
  return value;
}

/**
 * Widen the public Content-Security-Policy so a configured CAPTCHA widget can
 * load its script and iframe. Parse the header,
 * merge host sources into the relevant directives, keep directive order.
 * The provider scripts are external `<script src>` (not inline), so no hashes
 * are needed.
 */
export function withCaptchaCsp(csp: string, provider: CaptchaProvider): string {
  if (provider === "none") return csp;
  const meta = CAPTCHA_META[provider];
  const additions: Record<string, string[]> = {
    "script-src": meta.csp.script,
    "frame-src": meta.csp.frame,
    "connect-src": meta.csp.connect,
  };

  const parts = csp.split(";").map((p) => p.trim()).filter(Boolean);
  const order: string[] = [];
  const byName = new Map<string, string[]>();
  for (const part of parts) {
    const [name, ...rest] = part.split(/\s+/);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!byName.has(key)) order.push(key);
    byName.set(key, [...(byName.get(key) ?? []), ...rest]);
  }

  for (const [directive, sources] of Object.entries(additions)) {
    const existing = byName.get(directive);
    if (!existing) {
      order.push(directive);
      byName.set(directive, ["'self'", ...sources]);
      continue;
    }
    const next = new Set(existing);
    for (const source of sources) next.add(source);
    byName.set(directive, [...next]);
  }

  return order.map((directive) => [directive, ...(byName.get(directive) ?? [])].join(" ")).join("; ");
}
