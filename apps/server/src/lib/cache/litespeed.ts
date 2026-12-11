// SPDX-License-Identifier: MIT

import { parseEnvBool } from "@justflows/core";
import type { CacheObjectType } from "@justflows/sdk";
import { startedByLsnode } from "../runtime/litespeed-runtime.js";
import {
  CSS_PROVIDER_PREFIX,
  MENUS_PREFIX,
  PAGE_CACHE_PREFIX,
  SITE_CTX_PREFIX,
  THEME_MODS_PREFIX,
} from "./public-cache.js";

/**
 * LiteSpeed Cache (LSCache) support.
 *
 * LiteSpeed Web Server and OpenLiteSpeed keep a page cache in front of the
 * app. The app steers it with response headers only: `X-LiteSpeed-Cache-Control`
 * says whether a response may be stored, `X-LiteSpeed-Tag` labels it, and
 * `X-LiteSpeed-Purge` on any later response drops every page with a tag.
 *
 * Purges are queued here and sent on the next response this process gives for
 * that site — normally the admin save that caused them. Off by default
 * (`JF_LSCACHE_ENABLED`), and inert unless the app runs behind LiteSpeed.
 */

export const LSCACHE_DEFAULT_TTL = 600;
export const LSCACHE_MAX_TTL = 604_800;

/** Cookies that change what a page shows. Their value becomes part of the cache key. */
export const LSCACHE_VARY_COOKIES = ["jf_session", "jf_locale"] as const;

/**
 * The cookie LiteSpeed always adds to its cache key, on LiteSpeed Web Server
 * and on OpenLiteSpeed alike. A request without it and one with it never share
 * a cached page. `X-LiteSpeed-Vary` and rewrite rules do not change the lookup
 * on OpenLiteSpeed (checked on 1.9.5), so this cookie is what keeps a
 * signed-in visitor or one with a chosen language from getting the page
 * cached for an anonymous visitor.
 */
export const LSCACHE_VARY_COOKIE = "_lscache_vary";

/** As long as `jf_locale`, the longest-lived cookie it stands for. */
const LSCACHE_VARY_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export type LiteSpeedSource = "env" | "lsnode" | "request" | null;

export interface LiteSpeedDetection {
  detected: boolean;
  /** `env`: JF_LITESPEED=1; `lsnode`: started by LiteSpeed's Node runtime; `request`: LiteSpeed announced its cache on a request. */
  source: LiteSpeedSource;
}

export interface LiteSpeedCacheSettings {
  enabled: boolean;
  ttlSeconds: number;
}

let requestSeen = false;

/** A request carried `X-LSCACHE`, which LiteSpeed adds when its cache module is on. */
export function noteLiteSpeedRequest(headers: Record<string, string | string[] | undefined>): void {
  if (requestSeen) return;
  const value = headers["x-lscache"];
  if (typeof value === "string" && value.trim() !== "") requestSeen = true;
}

/** Test helper: forget what earlier requests announced. */
export function resetLiteSpeedDetection(): void {
  requestSeen = false;
}

export { startedByLsnode };

/**
 * Whether LiteSpeed sits in front of this process. `JF_LITESPEED=1` declares a
 * reverse proxy that cannot be seen from here; `JF_LITESPEED=0` hides the
 * feature even when LiteSpeed is detected.
 */
export function detectLiteSpeed(env: NodeJS.ProcessEnv = process.env, title: string = process.title): LiteSpeedDetection {
  const forced = env.JF_LITESPEED?.trim();
  if (forced) {
    const on = parseEnvBool(forced, false);
    return { detected: on, source: on ? "env" : null };
  }
  if (startedByLsnode(env, title)) return { detected: true, source: "lsnode" };
  if (requestSeen) return { detected: true, source: "request" };
  return { detected: false, source: null };
}

function ttlFrom(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return LSCACHE_DEFAULT_TTL;
  return Math.min(n, LSCACHE_MAX_TTL);
}

export function getLiteSpeedSettings(env: NodeJS.ProcessEnv = process.env): LiteSpeedCacheSettings {
  return {
    enabled: parseEnvBool(env.JF_LSCACHE_ENABLED, false),
    ttlSeconds: ttlFrom(env.JF_LSCACHE_TTL),
  };
}

/** The switch is on and LiteSpeed is in front. Anything else sends no LiteSpeed headers. */
export function liteSpeedCacheActive(env: NodeJS.ProcessEnv = process.env): boolean {
  return getLiteSpeedSettings(env).enabled && detectLiteSpeed(env).detected;
}

/* ------------------------------------------------------------------ tags */

/** One LiteSpeed vhost can serve several sites, so every tag starts with the site. */
export function siteTag(siteId: string | undefined): string {
  const compact = (siteId ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return `jf_${compact || "site"}`;
}

/** `page:html:` → `page_html`: the tag names follow the object cache's key prefixes. */
function prefixTag(prefix: string): string {
  return prefix.replace(/:+$/, "").replace(/[^a-z0-9]+/gi, "_");
}

const OBJECT_TAG: Record<CacheObjectType, string> = {
  pages: prefixTag(PAGE_CACHE_PREFIX),
  content: prefixTag("content:"),
  menus: prefixTag(MENUS_PREFIX),
  theme: prefixTag(THEME_MODS_PREFIX),
  cssProviders: prefixTag(CSS_PROVIDER_PREFIX),
  site: prefixTag(SITE_CTX_PREFIX),
};

export function objectTag(siteId: string | undefined, object: CacheObjectType): string {
  return `${siteTag(siteId)}_${OBJECT_TAG[object]}`;
}

/** Entry ids are UUIDs or numbers; anything else is reduced to tag-safe characters. */
export function entryTag(siteId: string | undefined, entryId: string): string {
  return `${siteTag(siteId)}_entry_${entryId.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

export function contentTypeTag(siteId: string | undefined, type: string): string {
  return `${siteTag(siteId)}_type_${type.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
}

/**
 * Tags for a public HTML page. A page is drawn from every object layer (its
 * entry, menus, theme, CSS provider, site settings), so it carries all of them
 * and a change in any layer drops it.
 */
export function pageTags(siteId: string | undefined, entry?: { id?: string; type?: string }): string[] {
  const tags = [siteTag(siteId), ...Object.keys(OBJECT_TAG).map((object) => objectTag(siteId, object as CacheObjectType))];
  if (entry?.type) tags.push(contentTypeTag(siteId, entry.type));
  if (entry?.id) tags.push(entryTag(siteId, entry.id));
  return tags;
}

/* ----------------------------------------------------------------- purges */

/**
 * A queue key for "every site": sent as `X-LiteSpeed-Purge: *`. A site's own
 * queue holds at most its six object tags and its site tag, so the map is
 * bounded by the number of sites.
 */
const ALL = "*";

const pending = new Map<string, Set<string>>();

function siteKey(siteId: string | undefined): string {
  return siteTag(siteId);
}

function queue(key: string, tags: string[]): void {
  if (!liteSpeedCacheActive()) return;
  const set = pending.get(key) ?? new Set<string>();
  for (const tag of tags) set.add(tag);
  pending.set(key, set);
}

/** Purge the tags of the object layers a change touched. */
export function queueLiteSpeedObjectPurge(siteId: string | undefined, objects: readonly CacheObjectType[]): void {
  if (objects.length === 0) return;
  queue(siteKey(siteId), objects.map((object) => objectTag(siteId, object)));
}

/** Purge every page of one site, or of every site when no site is known and `all` is set. */
export function queueLiteSpeedSitePurge(siteId: string | undefined, opts?: { all?: boolean }): void {
  if (opts?.all || !siteId) {
    queue(ALL, [ALL]);
    return;
  }
  queue(siteKey(siteId), [siteTag(siteId)]);
}

/** Test helper. */
export function clearLiteSpeedPurgeQueue(): void {
  pending.clear();
}

/** Peek without taking: the queued tags for a site, plus a pending purge of everything. */
export function pendingLiteSpeedPurges(siteId: string | undefined): string[] {
  return [...(pending.get(ALL) ?? []), ...(pending.get(siteKey(siteId)) ?? [])];
}

/**
 * Take the purges this response should carry: the site's own queue and a
 * pending purge of everything. Returns the header value, or null.
 */
export function takeLiteSpeedPurgeHeader(siteId: string | undefined): string | null {
  const all = pending.get(ALL);
  const key = siteKey(siteId);
  const own = pending.get(key);
  if (all?.size) {
    pending.delete(ALL);
    pending.delete(key);
    return "*";
  }
  if (!own?.size) return null;
  pending.delete(key);
  return [...own].map((tag) => `tag=${tag}`).join(", ");
}

/* ------------------------------------------------------- response policy */

/** Surfaces that are never a public page, whatever headers they send. */
const NEVER_CACHE = /^\/(admin|api|ext|install|login|logout|register|account|platform-account|uploads|sw\.js)(\/|$)/i;

export interface LiteSpeedResponseInput {
  method: string;
  path: string;
  query: Record<string, unknown>;
  cookieHeader: string | undefined;
  authorization: string | undefined;
  statusCode: number;
  contentType: string | undefined;
  cacheControl: string | undefined;
  setCookie: boolean;
  ttlSeconds: number;
  /** A content type's shared cache lifetime for this page, when it has one. */
  contentTtl?: number;
  /** The response is shareable but outdated, such as a stale static-export file. */
  noStore?: boolean;
}

export interface LiteSpeedResponseHeaders {
  cacheControl: string;
  cacheable: boolean;
}

function hasCookie(header: string | undefined, name: string): boolean {
  if (!header) return false;
  return header.split(";").some((part) => part.trim().startsWith(`${name}=`));
}

/** The first value a `Cookie` header carries for `name`, or undefined. */
function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed.slice(name.length + 1);
  }
  return undefined;
}

/**
 * What this response does to each cookie it sets: the new value, or null when
 * it clears the cookie (empty value, `Max-Age=0` or an `Expires` in the past).
 */
function setCookieChanges(setCookie: number | string | readonly string[] | undefined): Map<string, string | null> {
  const changes = new Map<string, string | null>();
  if (setCookie === undefined || typeof setCookie === "number") return changes;
  const lines = typeof setCookie === "string" ? [setCookie] : setCookie;
  for (const line of lines) {
    const [pair = "", ...attributes] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq < 1) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const cleared =
      value === "" ||
      attributes.some((attribute) => {
        const [key = "", raw = ""] = attribute.split("=");
        const k = key.trim().toLowerCase();
        if (k === "max-age") return Number(raw.trim()) <= 0;
        if (k === "expires") return Date.parse(raw.trim()) <= Date.now();
        return false;
      });
    changes.set(name, cleared ? null : value);
  }
  return changes;
}

/**
 * The `_lscache_vary` value for a visitor: `session` while signed in, then the
 * chosen language. Empty for an anonymous visitor without a language cookie,
 * who shares the one public copy. The session token itself never goes in.
 */
export function liteSpeedVaryValue(cookies: { session?: string | null; locale?: string | null }): string {
  const parts: string[] = [];
  if (cookies.session) parts.push("session");
  const locale = (cookies.locale ?? "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 35);
  if (locale) parts.push(`locale-${locale}`);
  return parts.join(".");
}

export interface LiteSpeedVaryInput {
  cookieHeader: string | undefined;
  /** The response's `Set-Cookie` so far, to follow a sign-in, sign-out or language switch. */
  setCookie: number | string | readonly string[] | undefined;
  secure: boolean;
}

/**
 * The `Set-Cookie` line that brings `_lscache_vary` in line with the visitor's
 * session and language cookies as they stand after this response, or null
 * when it already matches. A response that changes it must not be cached: it
 * was looked up under the old value.
 */
export function liteSpeedVaryCookie(input: LiteSpeedVaryInput): string | null {
  const changes = setCookieChanges(input.setCookie);
  const after = (name: string): string | undefined =>
    changes.has(name) ? (changes.get(name) ?? undefined) : cookieValue(input.cookieHeader, name);
  const wanted = liteSpeedVaryValue({ session: after("jf_session"), locale: after("jf_locale") });
  const current = cookieValue(input.cookieHeader, LSCACHE_VARY_COOKIE) ?? "";
  if (wanted === current) return null;
  const attributes = `Path=/; HttpOnly; SameSite=Lax${input.secure ? "; Secure" : ""}`;
  if (!wanted) return `${LSCACHE_VARY_COOKIE}=; Max-Age=0; ${attributes}`;
  return `${LSCACHE_VARY_COOKIE}=${wanted}; Max-Age=${String(LSCACHE_VARY_MAX_AGE_SECONDS)}; ${attributes}`;
}

/**
 * Whether LiteSpeed may keep this response. Only an anonymous 200 HTML page
 * that the app itself marked shareable qualifies; everything else, the admin
 * and the API above all, is `no-cache`.
 */
export function liteSpeedCachePolicy(input: LiteSpeedResponseInput): LiteSpeedResponseHeaders {
  const noCache = { cacheControl: "no-cache", cacheable: false };
  if (input.method !== "GET" && input.method !== "HEAD") return noCache;
  if (input.noStore) return noCache;
  if (NEVER_CACHE.test(input.path)) return noCache;
  if (input.statusCode !== 200 || input.setCookie) return noCache;
  if (!/^text\/html\b/i.test(input.contentType ?? "")) return noCache;
  if (input.authorization) return noCache;
  if (hasCookie(input.cookieHeader, "jf_session")) return noCache;
  if (input.query.preview !== undefined || input.query.jf_preview !== undefined) return noCache;
  /**
   * `private` and `no-store` are the app saying "this one person's view". A
   * bare `no-cache` is only the browser revalidation hint public HTML gets
   * while browser caching is off, and LiteSpeed ignores Cache-Control once
   * X-LiteSpeed-Cache-Control is present.
   */
  if (/\b(private|no-store)\b/i.test(input.cacheControl ?? "")) return noCache;
  const ttl = input.contentTtl !== undefined && input.contentTtl > 0
    ? Math.min(input.contentTtl, input.ttlSeconds)
    : input.ttlSeconds;
  return { cacheControl: `public, max-age=${String(ttl)}`, cacheable: true };
}

export function liteSpeedVaryHeader(): string {
  return LSCACHE_VARY_COOKIES.map((name) => `cookie=${name}`).join(", ");
}
