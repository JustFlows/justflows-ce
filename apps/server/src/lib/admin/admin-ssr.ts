// SPDX-License-Identifier: MIT

import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Request, Response } from "express";
import { getJfRoot } from "../runtime/jf-root.js";
import { logSafe } from "../security/log-safe.js";
import { ADMIN_UI_LOCALES } from "../i18n/locales.js";

interface SerializedResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

interface AdminSsrPayload {
  url: string;
  locale: string;
  adminBasePath: string;
  responses: Record<string, SerializedResponse>;
}

type RenderAdmin = (url: string, payload: AdminSsrPayload) => string;

const ADMIN_LOCALES = ADMIN_UI_LOCALES;
const SCRIPT_UNSAFE = /[<>&\u2028\u2029]/g;

function adminUiDist(): string {
  const root = getJfRoot();
  const candidates = [
    path.join(root, "apps/server/admin-ui/dist"),
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../admin-ui/dist"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0]!;
}

export function adminClientDir(): string {
  return path.join(adminUiDist(), "client");
}

export function adminClientIndex(): string {
  return path.join(adminClientDir(), "index.html");
}

function adminServerEntry(): string {
  return path.join(adminUiDist(), "server", "entry-server.js");
}

export function serializeAdminSsrData(value: unknown): string {
  return JSON.stringify(value).replace(
    SCRIPT_UNSAFE,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * The admin's own light/dark choice. Keep the name in sync with
 * `ADMIN_THEME_COOKIE` in `admin-ui/src/lib/admin-theme.ts`.
 */
export const ADMIN_THEME_COOKIE = "jf_admin_theme";

/**
 * Put the saved admin theme on `<html>` so the first paint already uses it.
 * Only the two fixed values are written; anything else follows the OS.
 */
export function applyAdminThemeAttribute(html: string, cookieValue: unknown): string {
  if (cookieValue !== "light" && cookieValue !== "dark") return html;
  return html.replace(/<html(\s|>)/, `<html data-jf-theme="${cookieValue}"$1`);
}

/**
 * Menus a signed-in user collapsed to icons, each kept in its own cookie and
 * marked on `<html>` so the first paint already shows them collapsed. Keep in
 * sync with `COLLAPSIBLE` in `admin-ui/src/lib/admin-nav-collapse.ts`.
 */
export const ADMIN_COLLAPSE_COOKIES = {
  /** The main sidebar. */
  jf_admin_nav: "data-jf-nav",
  /** The Settings page's menu. */
  jf_admin_settings_nav: "data-jf-settings-nav",
} as const;

/** Mark `<html>` with `attribute="collapsed"` when the cookie says so; anything else leaves it alone. */
function applyCollapsedAttribute(html: string, attribute: string, cookieValue: unknown): string {
  if (cookieValue !== "collapsed") return html;
  return html.replace(/<html(\s|>)/, `<html ${attribute}="collapsed"$1`);
}

/** Mark `<html>` when the sidebar is collapsed so the first paint already shows icons only. */
export function applyAdminNavAttribute(html: string, cookieValue: unknown): string {
  return applyCollapsedAttribute(html, ADMIN_COLLAPSE_COOKIES.jf_admin_nav, cookieValue);
}

/** Apply every collapsed menu the request's cookies record. */
export function applyAdminCollapseAttributes(html: string, cookies: Record<string, unknown> | undefined): string {
  let out = html;
  for (const [cookie, attribute] of Object.entries(ADMIN_COLLAPSE_COOKIES)) out = applyCollapsedAttribute(out, attribute, cookies?.[cookie]);
  return out;
}

function preferredLocale(req: Request): string {
  const cookieLocale =
    typeof req.cookies?.jf_locale === "string" ? (req.cookies.jf_locale.split("-")[0] ?? "") : "";
  if ((ADMIN_LOCALES as readonly string[]).includes(cookieLocale)) return cookieLocale;
  const language = req.acceptsLanguages(...ADMIN_LOCALES);
  return typeof language === "string" ? language : "en";
}

export function adminPrefetchPaths(originalUrl: string): string[] {
  const url = new URL(originalUrl, "http://justflows.local");
  const pathname = url.pathname.replace(/\/$/, "") || "/";
  const paths = new Set<string>([
    "/api/site/identity",
    "/api/updates",
    "/api/plugins/admin-menu",
    "/api/auth/me",
    "/api/preferences",
    /** Entry counts beside each content type in the sidebar. */
    "/api/content/counts",
    ...ADMIN_LOCALES.map((locale) => `/api/i18n/${locale}`),
  ]);
  if (url.searchParams.get("preview") === "1") paths.add("/api/site/identity?preview=1");

  if (pathname === "/admin") {
    /** Home: setup steps, drafts to pick up, and plugin cards render on first paint. */
    paths.add("/api/dashboard/setup");
    paths.add("/api/content?status=draft&limit=5");
    paths.add("/api/content?status=scheduled&limit=5");
    paths.add("/api/plugins/dashboard-panels");
    return [...paths];
  }
  if (pathname === "/admin/content") {
    paths.add("/api/languages");
    paths.add("/api/settings");
    paths.add("/api/content-types");
  } else if (pathname === "/admin/content/new") {
    const type = url.searchParams.get("type") ?? "post";
    paths.add("/api/languages/active");
    paths.add(`/api/content-types/${encodeURIComponent(type)}`);
  } else if (/^\/admin\/content\/[^/]+\/builder$/.test(pathname)) {
    const id = pathname.split("/")[3]!;
    paths.add(`/api/content/${encodeURIComponent(id)}`);
    paths.add("/api/blocks");
    paths.add("/api/menus");
    paths.add("/api/headers/options");
    paths.add("/api/reusable-blocks");
    paths.add("/api/themes/patterns");
  } else if (/^\/admin\/content\/[^/]+$/.test(pathname)) {
    const id = pathname.split("/")[3]!;
    paths.add("/api/languages/active");
    paths.add("/api/settings");
    paths.add("/api/headers/options");
    paths.add(`/api/content/${encodeURIComponent(id)}`);
  } else if (pathname === "/admin/content-types") {
    paths.add("/api/content-types");
  } else if (pathname === "/admin/taxonomies") {
    paths.add("/api/taxonomies");
  } else if (pathname === "/admin/media") {
    paths.add("/api/media");
  } else if (pathname === "/admin/plugins") {
    paths.add("/api/plugins");
  } else if (/^\/admin\/plugins\/[^/]+\/settings$/.test(pathname)) {
    const id = pathname.split("/")[3]!;
    paths.add(`/api/plugins/${encodeURIComponent(id)}/settings`);
  } else if (pathname === "/admin/themes") {
    paths.add("/api/themes");
  } else if (pathname === "/admin/themes/customize") {
    paths.add("/api/template-parts/footer");
    paths.add("/api/headers");
    paths.add("/api/menus");
    paths.add("/api/site/identity");
    paths.add("/api/languages/active");
    paths.add("/api/themes/customize");
  } else if (pathname === "/admin/design") {
    paths.add("/api/css-providers");
  } else if (pathname === "/admin/menus") {
    paths.add("/api/menus");
    paths.add("/api/languages");
    paths.add("/api/content-types");
  } else if (pathname === "/admin/users") {
    paths.add("/api/users");
  } else if (pathname === "/admin/settings") {
    paths.add("/api/settings");
  } else if (pathname === "/admin/comments") {
    paths.add("/api/comments?status=pending");
  } else if (pathname === "/admin/marketplace") {
    paths.add("/api/marketplace");
    paths.add("/api/plugins");
    paths.add("/api/themes");
  } else if (pathname === "/admin/settings/tools") {
    paths.add("/api/performance/settings");
    paths.add("/api/cache/settings");
    paths.add("/api/performance/stats");
    paths.add("/api/cache/stats");
  } else if (pathname === "/admin/settings/diagnostics") {
    paths.add("/api/diagnostics");
  } else if (pathname === "/admin/platform/workspaces" || pathname === "/admin/platform/sites") {
    paths.add("/api/platform/overview");
  } else if (pathname === "/admin/platform/defaults") {
    paths.add("/api/platform/quota-defaults");
  } else if (/^\/admin\/platform\/workspaces\/[^/]+$/.test(pathname)) {
    const id = pathname.split("/")[4] ?? "";
    paths.add(`/api/platform/tenants/${encodeURIComponent(id)}`);
  } else if (/^\/admin\/platform\/sites\/[^/]+\/users$/.test(pathname)) {
    const id = pathname.split("/")[4] ?? "";
    paths.add(`/api/platform/sites/${encodeURIComponent(id)}/users`);
  } else if (/^\/admin\/platform\/sites\/[^/]+$/.test(pathname)) {
    const id = pathname.split("/")[4] ?? "";
    paths.add(`/api/platform/sites/${encodeURIComponent(id)}`);
  } else if (pathname === "/admin/settings/languages") {
    paths.add("/api/languages");
  } else if (pathname === "/admin/settings/security") {
    paths.add("/api/security/center");
  } else if (pathname === "/admin/settings/security/web-server") {
    paths.add("/api/security/web-server");
  } else if (pathname === "/admin/settings/security/integrity") {
    paths.add("/api/security/integrity");
  } else if (
    pathname === "/admin/settings/security/header-grade" ||
    pathname === "/admin/settings/security/headers" ||
    pathname === "/admin/settings/security/advanced"
  ) {
    paths.add("/api/security/headers");
  } else if (pathname === "/admin/settings/security/admin-path") {
    paths.add("/api/security/admin-path");
  } else if (pathname === "/admin/settings/security/passkeys") {
    paths.add("/api/security/passkeys");
  } else if (pathname === "/admin/settings/security/sign-in") {
    paths.add("/api/security/sign-in");
  } else if (pathname === "/admin/settings/account" || pathname === "/admin/settings/account") {
    paths.add("/api/auth/2fa");
    paths.add("/api/auth/passkeys");
  } else if (pathname === "/admin/settings/security/audit") {
    paths.add("/api/audit");
  }
  return [...paths];
}

/**
 * Host header for a loopback prefetch.
 *
 * The connection stays on 127.0.0.1, but that name is not a site once a
 * second hostname exists. The prefetch has to present the same Host the
 * browser used, or `/api/auth/me` 404s and the admin sidebar renders with
 * no role.
 */
export function ssrPrefetchHost(hostname: string, hostHeader: string | undefined): string {
  const header = hostHeader?.split(",")[0]?.trim() ?? "";
  if (!hostname) return header || "127.0.0.1";
  const port = header.startsWith("[") ? "" : (header.match(/:(\d+)$/)?.[1] ?? "");
  if (!port || port === "80" || port === "443") return hostname;
  return `${hostname}:${port}`;
}

async function fetchOne(
  origin: string,
  requestPath: string,
  cookie: string,
  host: string,
): Promise<SerializedResponse> {
  const url = new URL(requestPath, origin);
  const transport = url.protocol === "https:" ? https : http;
  return await new Promise((resolve, reject) => {
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          accept: "application/json",
          cookie,
          host,
        },
        timeout: 10_000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => {
          const headers: Record<string, string> = {};
          const contentType = response.headers["content-type"];
          if (typeof contentType === "string") headers["content-type"] = contentType;
          resolve({
            status: response.statusCode ?? 0,
            statusText: response.statusMessage ?? "",
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("SSR prefetch timed out")));
    req.end();
  });
}

async function addDerivedResponses(
  req: Request,
  origin: string,
  host: string,
  responses: Record<string, SerializedResponse>,
): Promise<void> {
  const pathname = new URL(req.originalUrl, "http://justflows.local").pathname;
  const derived = new Set<string>();
  const read = <T>(key: string): T | undefined => {
    try {
      return JSON.parse(responses[key]?.body ?? "") as T;
    } catch {
      return undefined;
    }
  };

  if (pathname === "/admin/content") {
    // Admin content list spans every language; the site's default
    // published locale must never gate what admins can see here.
    derived.add("/api/content");
  }
  if (/^\/admin\/content\/[^/]+$/.test(pathname)) {
    const id = pathname.split("/")[3]!;
    const content = read<{ type?: string; translationGroupId?: string }>(
      `/api/content/${encodeURIComponent(id)}`,
    );
    if (content?.type) derived.add(`/api/content-types/${encodeURIComponent(content.type)}`);
    if (content?.translationGroupId) {
      derived.add(
        `/api/content?translationGroupId=${encodeURIComponent(content.translationGroupId)}&limit=20`,
      );
    }
  }
  if (pathname === "/admin/menus") {
    const menus = read<{ menus?: Array<{ slug?: string }> }>("/api/menus");
    const slug = menus?.menus?.[0]?.slug;
    if (slug) derived.add(`/api/menus/${encodeURIComponent(slug)}`);
    // The "add items" content picker spans every language too — see
    // the /admin/content note above.
    const types = read<{ types?: Array<{ slug?: string }> }>("/api/content-types");
    const slugs = (types?.types ?? [])
      .map((type) => type.slug)
      .filter((slug): slug is string => Boolean(slug));
    const list = slugs.length > 0 ? slugs : ["page", "post"];
    for (const type of list) {
      derived.add(`/api/content?type=${encodeURIComponent(type)}&status=published&limit=100`);
    }
  }
  const cookie = req.get("cookie") ?? "";
  await Promise.all(
    [...derived].map(async (requestPath) => {
      try {
        responses[requestPath] = await fetchOne(origin, requestPath, cookie, host);
      } catch {
        /* client can recover */
      }
    }),
  );
}

async function buildPayload(req: Request): Promise<AdminSsrPayload> {
  const { getAdminPathConfig, toInternalAdminPath, toPublicAdminPath } =
    await import("./admin-path.js");
  const adminConfig = await getAdminPathConfig();
  const payload: AdminSsrPayload = {
    url: toPublicAdminPath(req.originalUrl, adminConfig.path),
    locale: preferredLocale(req),
    adminBasePath: adminConfig.path,
    responses: {},
  };
  const configuredOrigin = (process.env.APP_URL ?? "").replace(/\/$/, "");
  let origin: string;
  const localPort = req.socket.localPort;
  if (Number.isInteger(localPort) && Number(localPort) > 0) {
    origin = `http://127.0.0.1:${localPort}`;
  } else {
    try {
      origin = new URL(configuredOrigin).origin;
    } catch {
      return payload;
    }
  }
  const cookie = req.get("cookie") ?? "";
  const host = ssrPrefetchHost(req.hostname, req.get("host"));
  await Promise.all(
    adminPrefetchPaths(
      toInternalAdminPath(
        new URL(payload.url, "http://justflows.local").pathname,
        adminConfig.path,
      ) ?? payload.url,
    ).map(async (requestPath) => {
      try {
        payload.responses[requestPath] = await fetchOne(origin, requestPath, cookie, host);
      } catch {
        /* client can recover */
      }
    }),
  );
  await addDerivedResponses(req, origin, host, payload.responses);
  return payload;
}

/** True when the installation has sites besides the main one. A failed read counts as one site. */
async function installationHasOtherSites(): Promise<boolean> {
  try {
    const { loadHostRecords } = await import("../tenancy/registry.js");
    const loaded = await loadHostRecords();
    return (loaded?.siteCount ?? 1) > 1;
  } catch {
    return false;
  }
}

/**
 * Plugin markup for the end of an admin document. A failed filter leaves the
 * page unchanged.
 */
async function appendAdminBody(html: string, req: Request): Promise<string> {
  try {
    const { ensurePluginRuntime, getRuntimeHooks } = await import("../plugins/plugin-runtime.js");
    await ensurePluginRuntime();
    const hooks = getRuntimeHooks();
    if (!hooks.has("admin.body")) return html;
    const { getTenantContext } = await import("../tenancy/context.js");
    const tenant = getTenantContext();
    const siteId = tenant?.siteId ?? "";
    const rootSite = tenant?.rootSite === true && (await installationHasOtherSites());
    const filtered = await hooks.applyFilter(
      "admin.body",
      "",
      { siteId, locale: preferredLocale(req), ...(rootSite ? { rootSite: true } : {}) },
      { siteId, source: "http" },
    );
    const extra = typeof filtered === "string" ? filtered : "";
    if (!extra) return html;
    const marker = "</body>";
    const at = html.lastIndexOf(marker);
    if (at < 0) return html;
    return `${html.slice(0, at)}${extra}\n${html.slice(at)}`;
  } catch (err) {
    console.error("[justflows] admin body filter failed", JSON.stringify({ path: logSafe(req.path) }), err);
    return html;
  }
}

async function loadRenderer(): Promise<RenderAdmin> {
  const entry = adminServerEntry();
  const module = (await import(pathToFileURL(entry).href)) as { render?: RenderAdmin; preloadPages?: () => Promise<void> };
  if (typeof module.render !== "function") throw new Error("Admin SSR bundle has no render export");
  /** Route pages are split into chunks; load them all so `render` stays synchronous. */
  if (typeof module.preloadPages === "function") await module.preloadPages();
  return module.render;
}

/**
 * Send a full page load of a Settings page's old address to its current one
 * under `/admin/settings`, on this site's admin path and with the same query.
 * Permanent, so browsers and bookmarks learn the new address.
 */
export async function redirectToSettingsPath(req: Request, res: Response, internalPath: string): Promise<void> {
  const { getAdminPathConfig, toPublicAdminPath } = await import("./admin-path.js");
  const adminConfig = await getAdminPathConfig();
  const queryAt = req.originalUrl.indexOf("?");
  const query = queryAt === -1 ? "" : req.originalUrl.slice(queryAt);
  res.setHeader("Cache-Control", "private, no-store");
  res.redirect(301, `${toPublicAdminPath(internalPath, adminConfig.path)}${query}`);
}

export async function renderAdminPage(req: Request, res: Response): Promise<void> {
  try {
    const [template, render, payload] = await Promise.all([
      fsp.readFile(adminClientIndex(), "utf-8"),
      loadRenderer(),
      buildPayload(req),
    ]);
    const appHtml = render(payload.url, payload);
    const adminAssetBase = `${payload.adminBasePath}/assets`;
    const html = await appendAdminBody(
      applyAdminCollapseAttributes(applyAdminThemeAttribute(template, req.cookies?.[ADMIN_THEME_COOKIE]), req.cookies)
        .replaceAll('src="/assets/', `src="${adminAssetBase}/`)
        .replaceAll('href="/assets/', `href="${adminAssetBase}/`)
        .replace("<!--ssr-outlet-->", appHtml)
        .replace(
          "<!--ssr-data-->",
          `<script id="jf-ssr-data" type="application/json">${serializeAdminSsrData(payload)}</script>`,
        ),
      req,
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.setHeader("Vary", "Cookie, Accept-Language");
    res.status(200).type("html").send(html);
  } catch (err) {
    console.error("[justflows] admin SSR failed", JSON.stringify({ path: logSafe(req.path) }), err);
    res.status(503).type("text/plain").send("Admin UI is temporarily unavailable.");
  }
}
