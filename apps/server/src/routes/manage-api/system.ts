// SPDX-License-Identifier: MIT

import { currentDelegate } from "../../lib/security/delegated-call.js";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { clientIp } from "../../lib/security/rate-limit.js";
import { listPlugins } from "../../lib/plugins/plugins-db.js";
import { activatePluginAdmin, deactivatePluginAdmin } from "../../lib/plugins/plugins-admin.js";
import { listThemes } from "../../lib/themes/themes-db.js";
import { getSiteId } from "../../lib/settings/site-settings.js";
import { activateThemeAdmin } from "../../lib/themes/themes-admin.js";
import { getJfCache, wipeCacheStorage } from "../../lib/cache/jf-cache.js";
import { inspectCacheStorage } from "../../lib/cache/public-cache.js";
import { QuotaRefusalError } from "../../lib/tenancy/quotas.js";
import { clearStaticExport, getStaticExportStatus, runStaticExport } from "../../lib/static-export/index.js";
import { getJustflowsVersion } from "../../lib/runtime/version.js";
import { MIGRATION_ORDER } from "../../lib/database/run-migrations.js";
import { recentDiagnosticErrors, debugMode } from "../../lib/runtime/diagnostics.js";
import { runHealthChecks } from "../../lib/runtime/health-checks.js";
import { sendServerError } from "../../lib/http/send-error.js";
import { isInstallationRootRequest } from "../../lib/tenancy/access.js";
import { ensureKeyCan, ensureSiteFeature, relay, sendJson } from "./envelope.js";
import type { Request } from "express";
import { blockRenderReport } from "../../lib/rendering/plugin-render-guard.js";

const router = Router();

function pluginActor(req: Request) {
  return {
    siteId: req.apiKeyOwner!.siteId,
    userId: req.apiKeyOwner!.userId,
    role: "api-key",
    ip: clientIp(req),
    userAgent: req.get("user-agent") ?? null,
  };
}

// The filesystem-touching routes carry their own express-rate-limit so CodeQL's
// js/missing-rate-limiting is satisfied independent of the per-key limiter.
const expensiveLimit = rateLimit({
  windowMs: 60_000,
  limit: 6,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => `manage-system:${req.apiKey?.id ?? clientIp(req)}`,
});

/* ------------------------------ plugins ------------------------------- */

router.get("/plugins", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "plugins:read"))) return;
  try {
    sendJson(req, res, { plugins: await listPlugins(req.apiKeyOwner!.siteId) });
  } catch (err) {
    sendServerError(res, "manage.plugins", err);
  }
});

router.post("/plugins/:id/activate", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "plugins:activate"))) return;
  try {
    relay(res, await activatePluginAdmin(req.params.id, pluginActor(req)));
  } catch (err) {
    sendServerError(res, "manage.plugins", err);
  }
});

router.post("/plugins/:id/deactivate", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "plugins:activate"))) return;
  try {
    relay(res, await deactivatePluginAdmin(req.params.id, pluginActor(req)));
  } catch (err) {
    sendServerError(res, "manage.plugins", err);
  }
});

/* ------------------------------- themes ------------------------------- */

router.get("/themes", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "themes:read"))) return;
  try {
    const siteId = await getSiteId();
    sendJson(req, res, { themes: siteId ? await listThemes(siteId) : [] });
  } catch (err) {
    sendServerError(res, "manage.themes", err);
  }
});

router.post("/themes/:id/activate", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "themes:activate"))) return;
  try {
    relay(
      res,
      await activateThemeAdmin(req.params.id, {
        userId: req.apiKeyOwner!.userId,
        role: "api-key",
        ip: clientIp(req),
        userAgent: req.get("user-agent") ?? null,
      }),
    );
  } catch (err) {
    sendServerError(res, "manage.themes", err);
  }
});

/* -------------------------------- cache ------------------------------- */

function requireRoot(res: { status(code: number): { json(body: unknown): void } }): boolean {
  if (!currentDelegate() && isInstallationRootRequest()) return true;
  res.status(403).json({ error: "This is managed on the main site." });
  return false;
}

router.get("/cache/stats", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "settings:read"))) return;
  if (!requireRoot(res)) return;
  try {
    const cache = getJfCache();
    const storage = await inspectCacheStorage();
    sendJson(req, res, { enabled: cache.enabled, stats: cache.getStats(), storage });
  } catch (err) {
    sendServerError(res, "manage.cache", err);
  }
});

router.post("/cache/clear", expensiveLimit, async (req, res) => {
  if (!(await ensureKeyCan(req, res, "settings:manage"))) return;
  if (!requireRoot(res)) return;
  try {
    const cache = getJfCache();
    await cache.clear();
    await wipeCacheStorage();
    res.json({ ok: true, enabled: cache.enabled, stats: cache.getStats() });
  } catch (err) {
    sendServerError(res, "manage.cache", err);
  }
});

/* --------------------------- static export --------------------------- */

router.get("/static-export", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "settings:read"))) return;
  if (!(await ensureSiteFeature(req, res, "feature.tools"))) return;
  try {
    sendJson(req, res, await getStaticExportStatus());
  } catch (err) {
    sendServerError(res, "manage.static-export", err);
  }
});

router.post("/static-export/run", expensiveLimit, async (req, res) => {
  if (!(await ensureKeyCan(req, res, "settings:manage"))) return;
  if (!(await ensureSiteFeature(req, res, "feature.tools"))) return;
  if (!isInstallationRootRequest()) {
    res.status(403).json({ error: "This is managed on the main site." });
    return;
  }
  const mode = (req.body as { mode?: unknown })?.mode === "incremental" ? "incremental" : "full";
  const siteId = await getSiteId();
  if (!siteId) {
    res.status(409).json({ ok: false, error: "Static export needs an installed site." });
    return;
  }
  try {
    const { claimManualExport, pushExportLog, watchManualExport } = await import("../../lib/static-export/manual-flight.js");
    const claimed = await claimManualExport(siteId);
    if (!claimed.ok) {
      if (claimed.retryAfterSeconds) res.setHeader("Retry-After", String(claimed.retryAfterSeconds));
      res.status(claimed.status).json({ ok: false, error: claimed.error, retryAfterSeconds: claimed.retryAfterSeconds });
      return;
    }
    const log: string[] = [];
    const run = (async () => {
      try {
        const summary = await runStaticExport({ mode, reason: "admin", log: (line) => { log.push(line); pushExportLog(claimed.job, line); } });
        claimed.job.state = summary.ok ? "completed" : "failed";
        return summary;
      } catch (err) {
        claimed.job.state = "failed";
        claimed.job.error = "Static export failed. Check the server logs and storage connection, then retry.";
        throw err;
      }
    })();
    watchManualExport(claimed.job, run.then(() => undefined, () => undefined));
    const summary = await run;
    res.json({ ok: summary.ok, summary, log });
  } catch (err) {
    if (err instanceof QuotaRefusalError) {
      res.status(500).json({ ok: false, error: err.message });
      return;
    }
    sendServerError(res, "manage.static-export", err);
  }
});

router.post("/static-export/clear", expensiveLimit, async (req, res) => {
  if (!(await ensureKeyCan(req, res, "settings:manage"))) return;
  if (!(await ensureSiteFeature(req, res, "feature.tools"))) return;
  if (!isInstallationRootRequest()) {
    res.status(403).json({ error: "This is managed on the main site." });
    return;
  }
  const siteId = await getSiteId();
  if (!siteId) {
    res.status(409).json({ ok: false, error: "Static export needs an installed site." });
    return;
  }
  try {
    const { claimManualExport, watchManualExport } = await import("../../lib/static-export/manual-flight.js");
    const claimed = await claimManualExport(siteId);
    if (!claimed.ok) {
      if (claimed.retryAfterSeconds) res.setHeader("Retry-After", String(claimed.retryAfterSeconds));
      res.status(claimed.status).json({ ok: false, error: claimed.error, retryAfterSeconds: claimed.retryAfterSeconds });
      return;
    }
    const run = (async () => {
      const result = await clearStaticExport({ force: (req.body as { force?: unknown })?.force === true });
      claimed.job.state = result.ok ? "completed" : "failed";
      return result;
    })();
    watchManualExport(claimed.job, run.then(() => undefined, () => undefined));
    const result = await run;
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    sendServerError(res, "manage.static-export", err);
  }
});

/* --------------------------- diagnostics ----------------------------- */

router.get("/diagnostics", async (req, res) => {
  if (!(await ensureKeyCan(req, res, "site:admin"))) return;
  if (!requireRoot(res)) return;
  try {
    sendJson(req, res, {
      version: getJustflowsVersion(),
      node: process.version,
      uptime: Math.floor(process.uptime()),
      debug: debugMode(),
      migrations: MIGRATION_ORDER,
      recentErrorCount: recentDiagnosticErrors().length,
      /** Plugin block types that were slow or stopped for taking too long (justflows-ce#316). */
      blockRenders: blockRenderReport(),
    });
  } catch (err) {
    sendServerError(res, "manage.diagnostics", err);
  }
});

router.get("/health", async (_req, res) => {
  if (!requireRoot(res)) return;
  res.json(await runHealthChecks());
});

export default router;
