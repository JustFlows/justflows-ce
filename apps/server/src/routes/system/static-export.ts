// SPDX-License-Identifier: MIT

import { QuotaRefusalError } from "../../lib/tenancy/quotas.js";
import { getTenantContext } from "../../lib/tenancy/context.js";
import type { StaticExportSummary } from "../../lib/static-export/index.js";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireInstallationRoot, requireRole } from "../../middleware/auth.js";
import { sendServerError } from "../../lib/http/send-error.js";
import { getJfRoot } from "../../lib/runtime/jf-root.js";
import { isInstallationRootRequest } from "../../lib/tenancy/access.js";
import {
  clearStaticExport,
  getStaticExportStatus,
  runStaticExport,
} from "../../lib/static-export/index.js";
import {
  applyStaticExportSettings,
  readStaticExportSettings,
  StaticExportSettingsSchema,
} from "../../lib/static-export/settings.js";
import {
  assertExportOrigin,
  getStaticExportConfig,
  noteListenerPort,
  siteLoopbackOrigin,
} from "../../lib/static-export/config.js";
import { isStaticExportAutoArmed, noteUnexportedSite } from "../../lib/static-export/auto.js";
import { isCurrentSiteStaticExportEnabled } from "../../lib/static-export/site-enabled.js";
import {
  claimManualExport,
  manualExportJob,
  pushExportLog,
  watchManualExport,
} from "../../lib/static-export/manual-flight.js";
import { reserveStaticExportAction, staticExportCooldownMessage } from "../../lib/static-export/action-cooldown.js";

const router = Router();

/**
 * The crawl origin is normally resolved from the environment; the request-body
 * override exists only for dev / a hybrid proxy. `assertExportOrigin` restricts
 * it to loopback or an origin the operator has already configured, so a
 * compromised admin session cannot turn the exporter into an SSRF probe / DoS
 * cannon against arbitrary hosts.
 */
function isAllowedCrawlBase(raw: string): boolean {
  try {
    assertExportOrigin(raw);
    return true;
  } catch {
    return false;
  }
}

/** A customer site must not learn the server directory the export is written to. */
function hideInstallPaths<T>(value: T): T {
  if (isInstallationRootRequest()) return value;
  const root = getJfRoot();
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") {
      if (!item.includes(root) && !item.includes("static-export-sites")) return item;
      return item
        .split(root)
        .join("")
        .replace(/\/?static-export-sites\/\S+/g, "this website's export");
    }
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(item)) {
        out[key] = key === "outDir" || key === "envPath" ? "" : walk(child);
      }
      return out;
    }
    return item;
  };
  return walk(value) as T;
}

const runLimit = rateLimit({
  windowMs: 60_000,
  limit: 6,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many export runs — wait a minute and retry." },
});

router.use(requireRole("administrator"), (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

const currentJobSite = () => getTenantContext()?.siteId ?? "root";

/** A customer website reads status. It cannot start, refresh, or delete an export. */
function refuseOtherSite(res: { status(code: number): { json(body: unknown): void } }): boolean {
  if (isInstallationRootRequest()) return false;
  res.status(403).json({ error: "This is managed on the main site." });
  return true;
}

function cooldown(res: { status(code: number): { json(body: unknown): void }; setHeader(name: string, value: string): void }, retryAfterSeconds: number): void {
  res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(429).json({
    ok: false,
    error: staticExportCooldownMessage(retryAfterSeconds),
    retryAfterSeconds,
  });
}

router.get("/status", async (_req, res) => {
  try {
    /**
     * Installation switch off: a subsite hides the card, so skip the manifest,
     * on-demand counts, and the per-site setting read.
     */
    const configured = getStaticExportConfig();
    if (!isInstallationRootRequest() && !configured.enabled) {
      res.json({
        hasExport: false,
        onDemand: null,
        lastRun: null,
        running: false,
        siteEnabled: false,
        installationEnabled: false,
        mode: configured.mode,
        auto: configured.auto,
        autoArmed: false,
        storageDriver: process.env.STATIC_EXPORT_STORAGE_DRIVER === "s3" ? "s3" : "local",
      });
      return;
    }
    const status = await getStaticExportStatus();
    if (
      status.configured?.enabled &&
      status.configured.auto &&
      status.configured.mode !== "on-demand" &&
      !status.lastRun
    ) {
      noteUnexportedSite();
    }
    const siteId = currentJobSite();
    const job = manualExportJob(siteId);
    const siteEnabled = await isCurrentSiteStaticExportEnabled();
    if (!isInstallationRootRequest()) {
      res.json({
        hasExport: status.hasExport,
        onDemand: status.onDemand,
        lastRun: status.lastRun
          ? {
              generatedAt: status.lastRun.generatedAt,
              mode: status.lastRun.mode,
              pages: status.lastRun.pages,
              assets: status.lastRun.assets,
              publicUrl: "",
            }
          : null,
        running: job?.state === "running",
        siteEnabled,
        installationEnabled: status.configured.enabled,
        mode: status.configured.mode,
        auto: status.configured.auto,
        autoArmed: isStaticExportAutoArmed(),
        storageDriver: process.env.STATIC_EXPORT_STORAGE_DRIVER === "s3" ? "s3" : "local",
      });
      return;
    }
    res.json(hideInstallPaths({ ...status, running: job?.state === "running", job, siteEnabled }));
  } catch (err) {
    sendServerError(res, "static-export", err);
  }
});

router.post("/run", runLimit, async (req, res) => {
  if (refuseOtherSite(res)) return;

  const body = (req.body ?? {}) as {
    mode?: unknown;
    baseUrl?: unknown;
    publicUrl?: unknown;
    async?: unknown;
  };
  const mode = body.mode === "incremental" ? "incremental" : "full";
  const baseUrlRaw =
    typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : "";
  noteListenerPort(req.socket.localPort);
  if (baseUrlRaw && !isAllowedCrawlBase(baseUrlRaw)) {
    res.status(400).json({
      ok: false,
      error: "baseUrl must be loopback or an origin already configured for this site.",
    });
    return;
  }
  const baseUrl = baseUrlRaw || undefined;
  const publicUrl = typeof body.publicUrl === "string" ? body.publicUrl.trim() : undefined;
  if (publicUrl && !/^https?:\/\/[^\s"'<>`\\]+$/i.test(publicUrl)) {
    res.status(400).json({ ok: false, error: "publicUrl must be an http(s) URL." });
    return;
  }

  // Off production, crawl over loopback on the port this connection arrived on,
  // so a non-default dev port just works. On production the crawl origin is
  // resolved from STATIC_EXPORT_CRAWL_URL / APP_URL in getStaticExportConfig —
  // a raw 127.0.0.1:PORT is not this app behind a proxy (Passenger, Plesk).
  const isProd = process.env.NODE_ENV === "production";
  const localPort = req.socket.localPort;
  const resolvedBase =
    baseUrl ?? (!isProd && localPort ? siteLoopbackOrigin(localPort) : undefined);

  let claimed: Awaited<ReturnType<typeof claimManualExport>>;
  try {
    claimed = await claimManualExport(currentJobSite());
  } catch (err) {
    sendServerError(res, "static-export", err);
    return;
  }
  if (!claimed.ok) {
    if (claimed.retryAfterSeconds) cooldown(res, claimed.retryAfterSeconds);
    else res.status(claimed.status).json({ ok: false, error: claimed.error });
    return;
  }
  const job = claimed.job;
  let summary: StaticExportSummary | undefined;
  const run = (async () => {
    try {
      summary = await runStaticExport({
        mode,
        baseUrl: resolvedBase,
        publicUrl,
        reason: "admin",
        log: (line) => pushExportLog(job, line),
      });
      job.summary = summary;
      job.state = summary.ok ? "completed" : "failed";
      if (!summary.ok) job.error = "Export finished with errors.";
    } catch (err) {
      console.error(
        "[static-export] run failed:",
        JSON.stringify(String(err).replace(/\n/g, "").replace(/\r/g, "")),
      );
      job.state = "failed";
      job.error = err instanceof QuotaRefusalError ? err.message : "Static export failed. Check the server logs and storage connection, then retry.";
      pushExportLog(job, "✗ Static export failed.");
    }
  })();
  watchManualExport(job, run);
  if (body.async === true) {
    res.status(202).json({ ok: true, jobId: job.id });
    return;
  }
  // Preserve the synchronous contract used by existing CLI/API clients.
  await run;
  res.status(job.error ? 500 : 200).json(
    hideInstallPaths({
      ok: job.state === "completed",
      summary,
      error: job.error,
      log: job.log,
    }),
  );
});

/** Delete the whole export directory. */
router.post("/clear", runLimit, async (req, res) => {
  if (refuseOtherSite(res)) return;
  let claimed: Awaited<ReturnType<typeof claimManualExport>>;
  try {
    claimed = await claimManualExport(currentJobSite());
  } catch (err) {
    sendServerError(res, "static-export", err);
    return;
  }
  if (!claimed.ok) {
    if (claimed.retryAfterSeconds) cooldown(res, claimed.retryAfterSeconds);
    else res.status(claimed.status).json({ ok: false, error: claimed.error });
    return;
  }
  const job = claimed.job;
  const run = (async () => {
    try {
      const result = await clearStaticExport({ force: (req.body as { force?: unknown })?.force === true });
      job.state = result.ok ? "completed" : "failed";
      if (!result.ok) job.error = "Could not clear the export.";
      return result;
    } catch (err) {
      job.state = "failed";
      job.error = "Could not clear the export.";
      throw err;
    }
  })();
  watchManualExport(job, run);
  try {
    const result = await run;
    res.status(result.ok ? 200 : 400).json(hideInstallPaths(result));
  } catch (err) {
    sendServerError(res, "static-export", err);
  }
});

/**
 * On-demand mode: mark every page of this website stale and purge its CDN.
 * The main site only. Mode, expiry and caps stay in the installation settings.
 */
router.post("/refresh", runLimit, async (_req, res) => {
  if (refuseOtherSite(res)) return;
  try {
    const { refreshOnDemandExport } = await import("../../lib/static-export/serve-on-demand.js");
    const { getStaticExportConfig } = await import("../../lib/static-export/config.js");
    if (getStaticExportConfig().mode !== "on-demand") {
      res.status(409).json({ ok: false, error: "Refreshing pages needs the on-demand export mode." });
      return;
    }
    const reserved = await reserveStaticExportAction(currentJobSite());
    if (!reserved.ok) {
      cooldown(res, reserved.retryAfterSeconds);
      return;
    }
    if (!(await refreshOnDemandExport())) {
      res.status(409).json({ ok: false, error: "Refreshing pages needs the on-demand export mode." });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    sendServerError(res, "static-export", err);
  }
});

/** Read the editable STATIC_EXPORT_* settings (from .env, with live fallbacks). */
router.get("/settings", async (_req, res) => {
  if (refuseOtherSite(res)) return;
  try {
    res.json(hideInstallPaths(await readStaticExportSettings()));
  } catch (err) {
    sendServerError(res, "static-export", err);
  }
});

/** Per-website export is changed from Platform → Website, not from this site. */
router.post("/site", (_req, res) => {
  res.status(403).json({ error: "This is managed on the main site." });
});

/** Persist the settings to .env and apply them without a restart. */
// These settings live in the shared .env and describe the root site.
router.post("/settings", requireInstallationRoot, async (req, res) => {
  const parsed = StaticExportSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid settings" });
    return;
  }
  try {
    res.json({ ok: true, ...(await applyStaticExportSettings(parsed.data)) });
  } catch (err) {
    sendServerError(res, "static-export", err);
  }
});

export default router;
