// SPDX-License-Identifier: MIT

import type { NextFunction, Request, Response } from "express";
import {
  defaultConfig,
  getSecurityHeadersConfig,
  resolveHeaders,
  type RequestArea,
} from "../lib/security/security-headers.js";
import {
  crossOriginResourcePolicyForHosts,
  frameAncestorsListsOrigins,
  getSiteCspOrigins,
  withSiteOriginCsp,
} from "../lib/security/site-origin-csp.js";
import { getAdminPathConfig, toInternalAdminPath } from "../lib/admin/admin-path.js";

/**
 * Escape hatch. A policy that locks the owner out of the admin has to be
 * recoverable without database access, so setting this in the environment
 * drops back to the shipped defaults on the next request.
 */
function killSwitchEngaged(): boolean {
  const flag = process.env.JF_SECURITY_HEADERS_DISABLED;
  return flag === "1" || flag === "true";
}

/** Everything the site owner does not theme is treated as the admin surface. */
const ADMIN_PATH_RE = /^\/(admin|api|login|register|install|assets|account|platform-account)(\/|$)/;

export function requestArea(path: string): RequestArea {
  return ADMIN_PATH_RE.test(path) ? "admin" : "public";
}

/**
 * Files a browser never runs as a document or a worker, so a Content-Security-
 * Policy on their own response does nothing. They still get every other
 * header, but skip the page-only CSP additions (theme media, CAPTCHA, custom
 * code, plugin sources), each of which costs lookups on every file request.
 * SVG, HTML, and other scripts (`/sw.js` is a worker) keep the full policy.
 */
const PASSIVE_FILE = /\.(?:css|map|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|mp3|ogg|wav|m4a)$/i;
const PAGE_SCRIPT = /^\/js\/[^/]+\.m?js$/i;

export function isPassiveFileRequest(path: string): boolean {
  return PASSIVE_FILE.test(path) || PAGE_SCRIPT.test(path);
}

/**
 * `req.secure` is authoritative now that the app sets `trust proxy` (see
 * server.ts), because Express only honours X-Forwarded-Proto from a trusted
 * hop. Reading the header directly, as this used to, meant any client could
 * assert its own connection was secure.
 */
export function isSecureRequest(req: Request): boolean {
  return req.secure;
}

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  Promise.all([
    getAdminPathConfig(),
    killSwitchEngaged() ? defaultConfig() : getSecurityHeadersConfig(),
  ])
    .then(async ([adminPath, config]) => {
      const internalPath = toInternalAdminPath(req.path, adminPath.path) ?? req.path;
      const ctx = { area: res.locals.jfPrivateContent ? "admin" as const : requestArea(internalPath), secure: isSecureRequest(req) };
      apply(res, config, ctx);
      if (config.removeServerHeader) res.removeHeader("Server");
      const pageOnly = !isPassiveFileRequest(req.path);
      if (ctx.area === "public" && pageOnly) {
        const { getThemeMediaOriginsForCsp, withThemeMediaCsp } = await import("../lib/themes/theme-media-csp.js");
        try {
          const origins = await getThemeMediaOriginsForCsp();
          if (origins.length) {
            rewriteCsp(res, (value) => withThemeMediaCsp(value, origins));
          }
        } catch { /* Retain the owner's original policy if theme discovery fails. */ }

        const { getCaptchaProviderForCsp, withCaptchaCsp } =
          await import("../lib/comments/comments-captcha-csp.js");
        const captchaProvider = await getCaptchaProviderForCsp();
        if (captchaProvider !== "none") {
          rewriteCsp(res, (value) => withCaptchaCsp(value, captchaProvider));
        }

        // Exported pages carry an inline `window.__JF_ORIGIN__` stamp. The hash
        // is harmless on server-rendered pages, so allow it on every public one.
        try {
          const { getStaticExportConfig } = await import("../lib/static-export/config.js");
          const { withOriginStampCsp } = await import("../lib/static-export/origin-stamp.js");
          const { originUrl } = getStaticExportConfig();
          rewriteCsp(res, (value) => withOriginStampCsp(value, originUrl));
        } catch {
          // A broken export config must not cost the page its other CSP additions.
        }
      }
      /**
       * Custom code (justflows-ce#94): each live inline snippet is allowed by its
       * hash, external ones by the operator's allowlist. Public pages only.
       * Hashes are applied again after plugins, because a plugin can add
       * `script-src-elem` later and that directive, not `script-src`, governs
       * `<script>` elements.
       */
      let customCodePolicy: { hashes: readonly string[]; script: readonly string[] } | null = null;
      if (ctx.area === "public" && pageOnly) {
        try {
          const { getSiteId } = await import("../lib/settings/site-settings.js");
          const siteId = await getSiteId();
          const { customCodeCsp, withCustomCodeHashes } = await import("../lib/custom-code/custom-code.js");
          const custom = siteId ? await customCodeCsp(siteId) : null;
          if (custom) {
            customCodePolicy = custom;
            const { applyCspSources } = await import("../lib/security/csp-sources.js");
            rewriteCsp(res, (value) => withCustomCodeHashes(applyCspSources(value, {
              "script-src": custom.script,
              ...(value.includes("script-src-elem") ? { "script-src-elem": custom.script } : {}),
              "connect-src": custom.connect,
              "img-src": custom.img,
              "frame-src": custom.frame,
            }), custom.hashes));
          }
        } catch {
          /** A broken custom code setting keeps the policy already on the response. */
        }
      }
      // Plugins name the third-party hosts their pages load (a payment provider, and so on)
      // before the site's own addresses are added to those same directives.
      try {
        const { getRuntimeHooks } = await import("../lib/plugins/plugin-runtime.js");
        const hooks = getRuntimeHooks();
        if (pageOnly && hooks.has("security.cspSources")) {
          const { getSiteId } = await import("../lib/settings/site-settings.js");
          const { applyCspSources } = await import("../lib/security/csp-sources.js");
          const siteId = (await getSiteId()) ?? "";
          const contribution = await hooks.applyFilter(
            "security.cspSources",
            {},
            { siteId, area: ctx.area },
            { siteId, source: "http" },
          );
          rewriteCsp(res, (value) => applyCspSources(value, contribution));
        }
      } catch {
        // A plugin that throws keeps the policy already on the response.
      }
      // Run after the other CSP additions so their new directives pick up the
      // site's own addresses too. A lookup failure keeps the owner's policy.
      try {
        const origins = await getSiteCspOrigins();
        if (origins.length) {
          rewriteCsp(res, (value) => withSiteOriginCsp(value, origins, { frameAncestors: ctx.area === "public" }));
          const corp = headerValue(res.getHeader("Cross-Origin-Resource-Policy"));
          if (corp) res.setHeader("Cross-Origin-Resource-Policy", crossOriginResourcePolicyForHosts(corp, origins));
          // SAMEORIGIN cannot name the platform address. frame-ancestors does.
          const enforced = headerValue(res.getHeader("Content-Security-Policy"));
          if (ctx.area === "public" && frameAncestorsListsOrigins(enforced)) {
            res.removeHeader("X-Frame-Options");
          }
        }
      } catch {
        // The site can still be served with the policy the owner configured.
      }
      /**
       * A plugin's `security.cspSources` can introduce `script-src-elem` after
       * the hashes above were written. Browsers then ignore `script-src` for
       * `<script>` elements, so the same hashes and allowlisted script origins
       * have to be on `script-src-elem` or the snippet stays in the page and
       * never runs.
       */
      if (customCodePolicy && (customCodePolicy.hashes.length > 0 || customCodePolicy.script.length > 0)) {
        try {
          const { applyCspSources } = await import("../lib/security/csp-sources.js");
          const { withCustomCodeHashes } = await import("../lib/custom-code/custom-code.js");
          const policy = customCodePolicy;
          rewriteCsp(res, (value) => withCustomCodeHashes(
            value.includes("script-src-elem")
              ? applyCspSources(value, { "script-src-elem": [...policy.script] })
              : value,
            policy.hashes,
          ));
        } catch {
          /** The policy already on the response keeps the earlier custom-code additions. */
        }
      }
    })
    .catch(() => {
      // Never let a configuration problem cost the visitor their response —
      // but never let it strip their protection either.
      apply(res, defaultConfig(), { area: requestArea(req.path), secure: isSecureRequest(req) });
    })
    .finally(next);
}

const CSP_HEADERS = ["Content-Security-Policy", "Content-Security-Policy-Report-Only"] as const;

/** Rewrite each Content-Security-Policy header the response carries; an absent or empty one is left alone. */
function rewriteCsp(res: Response, rewrite: (value: string) => string): void {
  for (const name of CSP_HEADERS) {
    const value = headerValue(res.getHeader(name));
    if (value) res.setHeader(name, rewrite(value));
  }
}

function headerValue(current: number | string | string[] | undefined): string {
  if (Array.isArray(current)) return current.join("; ");
  if (typeof current === "string") return current;
  return "";
}

function apply(
  res: Response,
  config: Parameters<typeof resolveHeaders>[0],
  ctx: Parameters<typeof resolveHeaders>[1],
): void {
  if (ctx.area === "admin") {
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
  for (const { name, value } of resolveHeaders(config, ctx)) {
    res.setHeader(name, value);
  }
}
