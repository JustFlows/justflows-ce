// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import ejs from "ejs";
import { Router, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { getControlDb } from "../../lib/database/db.js";
import { createWorkspace } from "../../lib/tenancy/provision.js";
import { isValidHostname, signupBaseDomain, signupSiteOrigin, slugify } from "../../lib/tenancy/host.js";
import { readSaasSettings, readSignupDatabaseTarget } from "../../lib/tenancy/saas-settings.js";
import { clientIp, consumeRateLimit, rateLimitRetryAfter } from "../../lib/security/rate-limit.js";

import { signupEmailAllowed } from "../../lib/security/signup-email-policy.js";
import { isInstallationRootRequest } from "../../lib/tenancy/access.js";
import { getTenantContext } from "../../lib/tenancy/context.js";
import { emailSiteOrigin } from "../../lib/email/email-asset-url.js";
import { processFindSites } from "../../lib/tenancy/find-sites.js";
import { confirmPendingSignup, findPendingSignup, startPendingSignup } from "../../lib/tenancy/pending-signups.js";
import { listPublicSubdomains } from "../../lib/tenancy/public-subdomains.js";
import { getJfRoot, viewsDir } from "../../lib/runtime/jf-root.js";

const router = Router();

const signupLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

router.post("/", signupLimit, async (req, res) => {
  /**
   * Signup belongs to the installation's main site. On any other host the
   * request's own address would end up in the confirmation link.
   */
  if (!isInstallationRootRequest()) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ip = clientIp(req);
  if (!consumeRateLimit(`signup:${ip}`, 5, 60 * 60 * 1000)) {
    res.setHeader("Retry-After", String(rateLimitRetryAfter(`signup:${ip}`)));
    res.status(429).json({ error: "Too many signup attempts. Try again later." });
    return;
  }
  const body = z.object({
    email: z.string().trim().toLowerCase().max(320).email(),
    password: z.string().min(12).max(1024),
    displayName: z.string().min(1).max(255),
    siteName: z.string().min(1).max(255),
    slug: z.string().min(1).max(60),
  }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.issues[0]?.message ?? "Invalid signup" });
    return;
  }
  const db = await getControlDb();
  const rows = await db.query<{ value: unknown }>("SELECT value FROM platform_settings WHERE setting_key = 'saas' LIMIT 1");
  const settings = readSaasSettings(rows[0]?.value);
  if (!settings?.signupEnabled) {
    res.status(403).json({ error: "Public signup is turned off." });
    return;
  }
  if (!signupEmailAllowed(body.data.email, settings.signupEmailPolicy)) {
    res.status(403).json({ error: "This email address is not permitted for signup." });
    return;
  }
  const base = signupBaseDomain(settings.baseDomain) ?? "";
  if (!isValidHostname(base)) {
    res.status(503).json({ error: "The operator has not configured a signup domain." });
    return;
  }
  const slug = slugify(body.data.slug);
  const hostname = `${slug}.${base}`;
  if (!isValidHostname(hostname)) {
    res.status(400).json({ error: "That site address is not valid." });
    return;
  }
  const username = slug.replace(/-/g, "").slice(0, 30) || "owner";
  const origin = signupSiteOrigin(
    hostname,
    // req.protocol and req.host honour forwarded headers only from proxies
    // the deployment trusts (`trust proxy`), never from the visitor directly.
    req.protocol ?? "http",
    req.host ?? req.get("host") ?? "",
  );
  // Visitors never supply a database. The platform operator chooses, on
  // Platform → Public signup, whether new workspaces stay here or go to one
  // separate database. That connection stays on the platform.
  const signupDatabase = settings.signupDatabaseMode === "separate" ? readSignupDatabaseTarget(rows[0]?.value) : null;
  if (settings.signupDatabaseMode === "separate" && !signupDatabase) {
    res.status(503).json({ error: "The operator has not configured the signup database." });
    return;
  }
  /**
   * With "Send a verification email" on, nothing is created yet: the signup
   * waits for its link to be confirmed (see pending-signups.ts).
   */
  if (settings.signupVerifyEmail) {
    const emailKey = `signup:email:${body.data.email}`;
    if (!consumeRateLimit(emailKey, 3, 60 * 60 * 1000)) {
      res.setHeader("Retry-After", String(rateLimitRetryAfter(emailKey)));
      res.status(429).json({ error: "Too many signup attempts. Try again later." });
      return;
    }
    const pending = await startPendingSignup(
      {
        email: body.data.email,
        password: body.data.password,
        displayName: body.data.displayName,
        siteName: body.data.siteName,
        slug,
        hostname,
        siteUrl: origin,
        username,
      },
      {
        hours: settings.signupVerifyHours,
        /**
         * A hosted platform links to its own website's confirmation page,
         * which calls this API; otherwise the link opens this installation's page.
         */
        verifyBaseUrl: settings.signupVerifyUrl || (await verifyPageUrl(req.protocol ?? "http", req.host ?? req.get("host") ?? "")),
      },
    );
    if (!pending.ok) {
      res.status(pending.status).json({ error: pending.error, ...(pending.code ? { code: pending.code } : {}) });
      return;
    }
    res.status(202).json({ ok: true, pending: true, hostname, email: body.data.email, expiresAt: pending.expiresAt });
    return;
  }
  const result = await createWorkspace({
    name: body.data.siteName,
    slug,
    userMode: "isolated",
    databaseMode: signupDatabase ? "separate" : "current",
    database: signupDatabase ?? undefined,
    siteName: body.data.siteName,
    hostname,
    siteUrl: origin,
    admin: {
      email: body.data.email,
      username,
      displayName: body.data.displayName,
      password: body.data.password,
    },
    actorId: null,
    platformOperator: false,
    requireNewOwner: true,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(201).json({
    ok: true,
    hostname: result.hostname,
    url: origin,
    adminUrl: `${origin}/admin`,
  });
});

/**
 * The confirmation page on this installation. The host comes from the
 * request the signup arrived on, which Express reads from forwarded headers
 * only behind a trusted proxy.
 */
/**
 * The confirmation page on the main site's stored address, so the Host
 * header of the signup request never decides where the token is sent. The
 * request's own address is used only when the main site has none stored.
 */
async function verifyPageUrl(protocol: string, host: string): Promise<string> {
  const root = getTenantContext()?.siteId;
  const stored = root ? await emailSiteOrigin(root).catch(() => null) : null;
  if (stored) return `${stored}/api/signup/verify`;
  const scheme = protocol === "https" ? "https" : "http";
  return `${scheme}://${host}/api/signup/verify`;
}

type VerifyPage = {
  status: number;
  title: string;
  lines: string[];
  action?: { url: string; token: string; label: string };
  link?: { url: string; label: string };
};

/** The page template; a build made before this page existed falls back to the source views. */
function verifyTemplate(): string {
  const built = path.join(viewsDir(), "signup-verify.ejs");
  return fs.existsSync(built) ? built : path.join(getJfRoot(), "apps/server/src/views/signup-verify.ejs");
}

async function sendVerifyPage(res: Response, page: VerifyPage): Promise<void> {
  const html = await ejs.renderFile(verifyTemplate(), {
    status: page.status >= 400 ? "Signup" : page.status === 201 ? "Ready" : "Confirm",
    title: page.title,
    lines: page.lines,
    action: page.action ?? null,
    link: page.link ?? null,
  });
  res
    .status(page.status)
    .set("Cache-Control", "no-store")
    .set("X-Robots-Tag", "noindex, nofollow, noarchive")
    .set("Referrer-Policy", "no-referrer")
    .type("html")
    .send(html);
}

const EXPIRED_LINES = [
  "This link was already used or has expired.",
  "If you already confirmed it, sign in to your new site. Otherwise, sign up again.",
];

const verifyLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

/**
 * The page a verification link opens. It only shows what will be created:
 * the site is created by the button's POST, so a mail scanner that opens the
 * link does not confirm the signup.
 */
/** A website's confirmation page calls these routes for JSON instead of the built-in page. */
function wantsJson(req: { accepts: (types: string[]) => string | false }): boolean {
  return req.accepts(["html", "json"]) === "json";
}

router.get("/verify", verifyLimit, async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  const pending = await findPendingSignup(token);
  if (wantsJson(req)) {
    res.set("Cache-Control", "no-store");
    if (!pending) {
      res.status(410).json({ error: "This link was already used or has expired.", code: "link_expired" });
      return;
    }
    res.json({ ok: true, siteName: pending.siteName, hostname: pending.hostname, email: pending.email });
    return;
  }
  if (!pending) {
    await sendVerifyPage(res, { status: 410, title: "Link expired", lines: EXPIRED_LINES });
    return;
  }
  await sendVerifyPage(res, {
    status: 200,
    title: "Confirm your email",
    lines: [
      `Confirm ${pending.email} to create ${pending.siteName} at ${pending.hostname}.`,
    ],
    action: { url: "/api/signup/verify", token, label: "Confirm and create my site" },
  });
});

router.post("/verify", verifyLimit, async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  const result = await confirmPendingSignup(token);
  if (req.is("application/json")) {
    res.set("Cache-Control", "no-store");
    if (result.ok) {
      res.status(201).json({ ok: true, hostname: result.hostname, url: result.url, adminUrl: result.adminUrl });
      return;
    }
    res.status(result.status).json({
      error: result.error,
      ...(result.status === 410 ? { code: "link_expired" } : result.code ? { code: result.code } : {}),
    });
    return;
  }
  /**
   * A link, not a redirect: browsers apply this page's `form-action 'self'`
   * to a redirect after the POST, which would block the site's own address.
   */
  if (result.ok) {
    await sendVerifyPage(res, {
      status: 201,
      title: "Your site is ready",
      lines: [`Your email is confirmed and ${result.hostname} has been created. Sign in with the email and password you chose.`],
      link: { url: result.adminUrl, label: "Sign in to your site" },
    });
    return;
  }
  if (result.status === 410) {
    await sendVerifyPage(res, { status: 410, title: "Link expired", lines: EXPIRED_LINES });
    return;
  }
  await sendVerifyPage(res, {
    status: result.status,
    title: "Your site could not be created",
    lines: [result.error, ...(result.status >= 500 ? ["Try the link again in a few minutes."] : [])],
  });
});

const FIND_SITES_WINDOW_MS = 15 * 60 * 1000;
const findSitesLimit = rateLimit({
  windowMs: FIND_SITES_WINDOW_MS,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

/**
 * Mail an owner the sites they own, for someone who forgot their site address.
 *
 * The answer is the same 202 whether or not the address owns sites, and the work
 * is not awaited, so the response neither lists nor confirms anything. Only the
 * address receives the list. The per-address limit applies to every address, so
 * a rate-limit answer does not disclose an account either.
 */
router.post("/find-sites", findSitesLimit, async (req, res) => {
  if (!isInstallationRootRequest()) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ip = clientIp(req);
  if (!consumeRateLimit(`findsites:ip:${ip}`, 60, FIND_SITES_WINDOW_MS)) {
    res.setHeader("Retry-After", String(rateLimitRetryAfter(`findsites:ip:${ip}`)));
    res.status(429).json({ error: "Too many requests. Try again later." });
    return;
  }
  const body = z.object({ email: z.string().trim().toLowerCase().max(320).email() }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  const email = body.data.email;
  /** Three an hour and five a day, so nobody can flood an owner's inbox. */
  for (const [key, max, windowMs] of [
    [`findsites:email:${email}`, 3, 60 * 60 * 1000],
    [`findsites:email-day:${email}`, 5, 24 * 60 * 60 * 1000],
  ] as const) {
    if (!consumeRateLimit(key, max, windowMs)) {
      res.setHeader("Retry-After", String(rateLimitRetryAfter(key)));
      res.status(429).json({ error: "Too many requests. Try again later." });
      return;
    }
  }
  void processFindSites(email, {
    ip,
    userAgent: (req.get("user-agent") ?? "").slice(0, 255) || null,
  });
  res.status(202).json({ ok: true });
});

const subdomainsLimit = rateLimit({
  windowMs: FIND_SITES_WINDOW_MS,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

/**
 * Public homepages on the platform's own subdomains, for the marketing sitemap.
 * Custom domains are not included. Only the installation root answers.
 */
router.get("/subdomains", subdomainsLimit, async (req, res) => {
  if (!isInstallationRootRequest()) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const ip = clientIp(req);
  if (!consumeRateLimit(`subdomains:ip:${ip}`, 120, FIND_SITES_WINDOW_MS)) {
    res.setHeader("Retry-After", String(rateLimitRetryAfter(`subdomains:ip:${ip}`)));
    res.status(429).json({ error: "Too many requests. Try again later." });
    return;
  }
  const requested = Number(req.query.page ?? 1);
  const page = Number.isInteger(requested) && requested >= 1 ? requested : 1;
  const summary = req.query.summary === "1";
  const listed = await listPublicSubdomains(page, summary);
  if (listed.pages > 0 && page > listed.pages) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({ page: listed.page, pages: listed.pages, total: listed.total, urls: listed.urls });
});

export default router;
