// SPDX-License-Identifier: MIT

import { randomUUID } from "node:crypto";
import { QuotaRefusalError } from "../tenancy/quotas.js";
import { getControlDb } from "../database/db.js";
import { sqlTimestamp as now } from "../database/sql-time.js";
import { getTenantContext, runWithTenant, type TenantRequestContext } from "../tenancy/context.js";
import { installationRootSiteId } from "../tenancy/registry.js";
import { withSiteUsers } from "../tenancy/site-users.js";
import { getStaticExportConfig, siteLoopbackOrigin } from "./config.js";
import { staticExportDriver } from "./object-storage.js";
import { clearStaticExport, getStaticExportStatus, runStaticExport } from "./index.js";
import {
  claimManualExport,
  manualExportJob,
  pushExportLog,
  watchManualExport,
  type ManualExportJob,
} from "./manual-flight.js";
import { reserveStaticExportAction, staticExportCooldownMessage } from "./action-cooldown.js";
import { isCurrentSiteStaticExportEnabled, setCurrentSiteStaticExportEnabled } from "./site-enabled.js";

/**
 * Static export for one website, run by a platform operator.
 *
 * The request itself is on the installation root. Each call opens that one
 * website (its database and its primary hostname) and does not look at any
 * other website. Hostnames come from `site_domains` by `site_id`, which is
 * indexed, and at most {@link MAX_HOSTS} of them are cleared.
 */

const SITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOSTNAME = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const MAX_HOSTS = 50;

export type SiteExportAction = "full" | "incremental" | "refresh" | "clear" | "enabled";

export interface SiteExportResult {
  status: number;
  body: Record<string, unknown>;
  retryAfterSeconds?: number;
}

/** Remember the installation root so later actions do not sort the sites table. */
let cachedRootId: string | null = null;

async function targetIsRoot(siteId: string): Promise<boolean> {
  const outer = getTenantContext();
  if (outer?.rootSite && outer.siteId) return outer.siteId === siteId;
  if (!cachedRootId) {
    const id = await installationRootSiteId();
    if (!id) return true;
    cachedRootId = id;
  }
  return cachedRootId === siteId;
}

async function hostnamesOf(siteId: string): Promise<string[]> {
  const control = await getControlDb();
  const rows = await control.query<{ hostname: string }>(
    `SELECT hostname FROM site_domains WHERE site_id = ? ORDER BY is_primary DESC, hostname LIMIT ${MAX_HOSTS}`,
    [siteId],
  );
  return rows
    .map((row) => String(row.hostname).toLowerCase())
    .filter((hostname) => HOSTNAME.test(hostname) && !hostname.includes(".."));
}

type Scoped<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

/**
 * Run `fn` as the target website: its database, and a tenant context whose
 * hostname and root flag select that website's export folder.
 */
async function withExportSite<T>(siteId: string, fn: (rootSite: boolean, hostnames: string[]) => Promise<T>): Promise<Scoped<T>> {
  if (!SITE_ID.test(siteId)) return { ok: false, status: 404, error: "That website was not found." };
  const rootSite = await targetIsRoot(siteId);
  const outer = getTenantContext();
  const scoped = await withSiteUsers(siteId, async () => {
    const base = getTenantContext();
    if (!base) throw new Error("No site");
    const hostnames = await hostnamesOf(siteId);
    const hostname = rootSite ? outer?.hostname || hostnames[0] || "" : hostnames[0] || "";
    const context: TenantRequestContext = { ...base, hostname, rootSite };
    return runWithTenant(context, () => fn(rootSite, hostnames));
  });
  if (!scoped.ok) {
    return scoped.status === 409
      ? { ok: false, status: 409, error: "This website's export cannot be changed while it is provisioning or deleted." }
      : { ok: false, status: scoped.status, error: scoped.error };
  }
  return { ok: true, value: scoped.value };
}

function jobView(job: ManualExportJob | null): Record<string, unknown> | null {
  if (!job) return null;
  return { id: job.id, state: job.state, log: job.log, error: job.error };
}

function refused(status: number, error: string, retryAfterSeconds?: number): SiteExportResult {
  const body: Record<string, unknown> = { ok: false, error };
  if (retryAfterSeconds) body.retryAfterSeconds = retryAfterSeconds;
  return { status, body, retryAfterSeconds };
}

async function record(actorId: string | null, siteId: string, detail: string): Promise<void> {
  const uuid = actorId && SITE_ID.test(actorId) ? actorId : null;
  await getControlDb()
    .then((control) =>
      control.run(
        "INSERT INTO platform_audit (id, actor_id, action, target, detail, created_at) VALUES (?, ?, 'site.static_export', ?, ?, ?)",
        [randomUUID(), uuid, siteId, detail.slice(0, 500), now()],
      ),
    )
    .catch(() => undefined);
}

/** Status for Platform → Website. One website, no server paths. */
export async function readSiteStaticExport(siteId: string): Promise<SiteExportResult> {
  const scoped = await withExportSite(siteId, async (rootSite) => {
    const status = await getStaticExportStatus();
    const siteEnabled = rootSite ? true : await isCurrentSiteStaticExportEnabled();
    const job = manualExportJob(siteId);
    return {
      installationRoot: rootSite,
      installationEnabled: status.configured.enabled,
      siteEnabled,
      mode: status.configured.mode,
      storageDriver: staticExportDriver(),
      hasExport: status.hasExport,
      onDemand: status.onDemand ? { pages: status.onDemand.pages, stale: status.onDemand.stale } : null,
      lastRun: status.lastRun
        ? {
            generatedAt: status.lastRun.generatedAt,
            mode: status.lastRun.mode,
            pages: status.lastRun.pages,
            assets: status.lastRun.assets,
          }
        : null,
      running: job?.state === "running",
      job: jobView(job),
    };
  });
  if (!scoped.ok) return { status: scoped.status, body: { error: scoped.error } };
  return { status: 200, body: scoped.value };
}

async function exportIsOn(): Promise<{ ok: true } | { ok: false; error: string }> {
  const configured = getStaticExportConfig();
  if (!configured.enabled) return { ok: false, error: "Static export is turned off for the installation." };
  if (!(await isCurrentSiteStaticExportEnabled())) return { ok: false, error: "Static export is turned off for this website." };
  return { ok: true };
}

function failJob(job: ManualExportJob, error: unknown): void {
  job.state = "failed";
  job.error = error instanceof QuotaRefusalError
    ? error.message
    : "Static export failed. Check the server logs and storage connection, then retry.";
  pushExportLog(job, "✗ Static export failed.");
}

/**
 * Run, refresh, clear, or switch static export for one website.
 * Full, incremental, refresh, and clear share one ten-minute window per website.
 */
export async function runSiteStaticExport(
  siteId: string,
  action: SiteExportAction,
  options: { enabled?: boolean; localPort?: number; actorId: string | null },
): Promise<SiteExportResult> {
  const scoped = await withExportSite(siteId, async (rootSite, hostnames) => {
    if (action === "enabled") {
      if (rootSite) {
        return refused(400, "The main site's static export switch is on Settings → Tools.");
      }
      if (typeof options.enabled !== "boolean") return refused(400, "enabled must be true or false.");
      const current = await isCurrentSiteStaticExportEnabled();
      if (current !== options.enabled) {
        await setCurrentSiteStaticExportEnabled(options.enabled);
        if (!options.enabled) {
          const { clearOnDemandExport } = await import("./serve-on-demand.js");
          await clearOnDemandExport().catch(() => false);
        }
      }
      await record(options.actorId, siteId, options.enabled ? "enabled" : "disabled");
      return { status: 200, body: { ok: true, siteEnabled: options.enabled } } satisfies SiteExportResult;
    }

    const allowed = await exportIsOn();
    if (!allowed.ok) return refused(409, allowed.error);

    if (action === "refresh") {
      if (getStaticExportConfig().mode !== "on-demand") {
        return refused(409, "Refreshing pages needs the on-demand export mode.");
      }
      const reserved = await reserveStaticExportAction(siteId);
      if (!reserved.ok) return refused(429, staticExportCooldownMessage(reserved.retryAfterSeconds), reserved.retryAfterSeconds);
      const { refreshOnDemandExport } = await import("./serve-on-demand.js");
      if (!(await refreshOnDemandExport())) return refused(409, "Refreshing pages needs the on-demand export mode.");
      await record(options.actorId, siteId, "refresh");
      return { status: 200, body: { ok: true } } satisfies SiteExportResult;
    }

    const claimed = await claimManualExport(siteId);
    if (!claimed.ok) return refused(claimed.status, claimed.error, claimed.retryAfterSeconds);
    const job = claimed.job;

    if (action === "clear") {
      let removed = false;
      const run = (async () => {
        try {
          const base = getTenantContext()!;
          const contexts = rootSite || hostnames.length === 0
            ? [base]
            : hostnames.map((hostname) => ({ ...base, hostname, rootSite: false }));
          let failed = false;
          for (const context of contexts) {
            const cleared = await runWithTenant(context, () => clearStaticExport());
            if (cleared.removed) removed = true;
            if (!cleared.ok) failed = true;
          }
          job.state = failed && !removed ? "failed" : "completed";
          if (job.state === "failed") job.error = "Could not clear the export.";
          else pushExportLog(job, removed ? "✓ Cleared this website's export." : "✓ Nothing to clear.");
        } catch (error) {
          failJob(job, error);
        }
      })();
      watchManualExport(job, run);
      await run;
      if (job.state === "failed") return refused(400, job.error ?? "Could not clear the export.");
      await record(options.actorId, siteId, "clear");
      return { status: 200, body: { ok: true, removed } } satisfies SiteExportResult;
    }

    const mode = action === "incremental" ? "incremental" : "full";
    const isProd = process.env.NODE_ENV === "production";
    const baseUrl = !isProd && options.localPort && rootSite ? siteLoopbackOrigin(options.localPort) : undefined;
    const run = (async () => {
      try {
        const summary = await runStaticExport({
          mode,
          baseUrl,
          reason: "admin",
          log: (line) => pushExportLog(job, line),
        });
        job.state = summary.ok ? "completed" : "failed";
        if (!summary.ok) job.error = "Export finished with errors.";
      } catch (error) {
        failJob(job, error);
      }
    })();
    watchManualExport(job, run);
    await record(options.actorId, siteId, mode);
    return { status: 202, body: { ok: true, jobId: job.id } } satisfies SiteExportResult;
  });

  if (!scoped.ok) return { status: scoped.status, body: { error: scoped.error } };
  return scoped.value;
}
