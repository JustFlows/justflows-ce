// SPDX-License-Identifier: MIT

import type { NextFunction, Request, Response } from "express";
import {
  getLiteSpeedSettings,
  liteSpeedCacheActive,
  liteSpeedCachePolicy,
  liteSpeedVaryCookie,
  liteSpeedVaryHeader,
  noteLiteSpeedRequest,
  pageTags,
  takeLiteSpeedPurgeHeader,
} from "../lib/cache/litespeed.js";
import { getTenantContext } from "../lib/tenancy/context.js";

/** What the page renderer tells this middleware about the entry it drew. */
export interface LiteSpeedPageEntry {
  id?: string;
  type?: string;
}

function headerText(value: number | string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/**
 * Adds the LiteSpeed Cache headers just before the response head is written,
 * when the status, content type, and Cache-Control are final. Runs after the
 * tenant context so the site is known. Does nothing unless LSCache is on and
 * LiteSpeed is in front.
 */
export function liteSpeedCacheMiddleware(req: Request, res: Response, next: NextFunction): void {
  noteLiteSpeedRequest(req.headers);
  if (!liteSpeedCacheActive()) { next(); return; }

  const siteId = getTenantContext()?.siteId;
  const original = res.writeHead.bind(res) as (...a: unknown[]) => Response;
  let applied = false;
  /**
   * Express writes the head through `res.writeHead` for both explicit and
   * implicit heads. Compression wraps the same method, so this only adds
   * headers and hands every argument on unchanged.
   */
  res.writeHead = function liteSpeedWriteHead(this: Response, ...args: unknown[]) {
    if (!applied && !this.headersSent) {
      applied = true;
      try {
        applyLiteSpeedHeaders(req, this, siteId, typeof args[0] === "number" ? args[0] : this.statusCode);
      } catch {
        /** Headers are best effort; a bad value must not fail the response. */
      }
    }
    return original(...args);
  } as Response["writeHead"];
  next();
}

/** Adds one `Set-Cookie` line next to any the response already sets. */
function appendSetCookie(res: Response, line: string): void {
  const current = res.getHeader("Set-Cookie");
  if (current === undefined) res.setHeader("Set-Cookie", line);
  else if (Array.isArray(current)) res.setHeader("Set-Cookie", [...current, line]);
  else res.setHeader("Set-Cookie", [String(current), line]);
}

export function applyLiteSpeedHeaders(req: Request, res: Response, siteId: string | undefined, statusCode: number): void {
  /**
   * Keep `_lscache_vary` in step with the session and language cookies first:
   * the line it adds counts as a cookie this response sets, so a response
   * that moves the visitor to another cache key is never stored.
   */
  const vary = liteSpeedVaryCookie({
    cookieHeader: req.headers.cookie,
    setCookie: res.getHeader("Set-Cookie"),
    secure: req.secure || (process.env.APP_URL ?? "").startsWith("https://"),
  });
  if (vary) appendSetCookie(res, vary);
  const policy = liteSpeedCachePolicy({
    method: req.method,
    path: req.path,
    query: req.query,
    cookieHeader: req.headers.cookie,
    authorization: req.headers.authorization,
    statusCode,
    contentType: headerText(res.getHeader("Content-Type")),
    cacheControl: headerText(res.getHeader("Cache-Control")),
    setCookie: res.getHeader("Set-Cookie") !== undefined,
    ttlSeconds: getLiteSpeedSettings().ttlSeconds,
    contentTtl: typeof res.locals.jfContentCacheTtl === "number" ? res.locals.jfContentCacheTtl : undefined,
    noStore: res.locals.jfLiteSpeedNoStore === true,
  });
  res.setHeader("X-LiteSpeed-Cache-Control", policy.cacheControl);
  if (policy.cacheable) {
    const entry = res.locals.jfLiteSpeedEntry as LiteSpeedPageEntry | undefined;
    res.setHeader("X-LiteSpeed-Tag", pageTags(siteId, entry).join(","));
    res.setHeader("X-LiteSpeed-Vary", liteSpeedVaryHeader());
  }
  const purge = takeLiteSpeedPurgeHeader(siteId);
  if (purge) res.setHeader("X-LiteSpeed-Purge", purge);
}
