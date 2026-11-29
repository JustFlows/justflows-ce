// SPDX-License-Identifier: MIT

import type { DbClient } from "../database/db.js";
import { getControlDb } from "../database/db.js";
import { registerCoreJob } from "../jobs/core-jobs.js";
import { sqlTime, type JobQueueRow } from "../jobs/job-queue-db.js";
import { getDurableJobQueue } from "../plugins/plugin-jobs.js";
import type { QueuedJobResult } from "../jobs/job-queue.js";
import { getJustflowsVersion } from "../runtime/version.js";
import { installationRootSiteId } from "../tenancy/registry.js";
import { deliverBackup, type BackupDestination } from "./destinations.js";
import { buildNetworkBackup, buildSiteBackup, buildSubsiteBackups, type BackupArtifact } from "./workspace-backup.js";
import { assertPassphrase } from "./archive-crypto.js";
import { decryptSecret, encryptSecret } from "../security/secret-box.js";

export const AUTOMATIC_BACKUP_JOB = "backup.automatic";
const AUTOMATIC_BACKUP_SCAN_JOB = "backup.schedule-scan";
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const NO_PASSPHRASE = "The automatic backup has no passphrase. Set one in Tools → Backup.";

export type BackupFrequency = "daily" | "weekly" | "monthly";
export type BackupScheduleScope = "root" | "subsites" | "all" | "network";

export interface BackupScheduleInput {
  enabled: boolean;
  frequency: BackupFrequency;
  timeUtc: string;
  weekday: number;
  dayOfMonth: number;
  scope: BackupScheduleScope;
  destination: BackupDestination;
}

/** What the schedule form sends: the passphrase only when it changes. */
export interface BackupScheduleUpdate extends BackupScheduleInput {
  passphrase?: string;
}

export interface BackupScheduleState extends BackupScheduleInput {
  /** True when a passphrase is stored; the passphrase itself is never returned. */
  passphraseSet: boolean;
  nextRunAt: string | null;
  lastJobId: string | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
}

interface ScheduleRow {
  site_id: string;
  enabled: boolean | number;
  frequency: string;
  time_utc: string;
  weekday: number;
  day_of_month: number;
  scope: string;
  destination: string;
  next_run_at: Date | string | null;
  last_job_id: string | null;
  last_started_at: Date | string | null;
  last_finished_at: Date | string | null;
  last_status: string | null;
  last_error: string | null;
  passphrase_ciphertext?: string | null;
}

const defaults = (): BackupScheduleState => ({
  enabled: false,
  frequency: "daily",
  timeUtc: "02:00",
  weekday: 1,
  dayOfMonth: 1,
  scope: "all",
  destination: "s3",
  nextRunAt: null,
  lastJobId: null,
  lastStartedAt: null,
  lastFinishedAt: null,
  lastStatus: null,
  lastError: null,
  passphraseSet: false,
});

function iso(value: Date | string | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(" ", "T") + (String(value).includes("Z") ? "" : "Z"));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function state(row?: ScheduleRow): BackupScheduleState {
  if (!row) return defaults();
  return {
    enabled: row.enabled === true || Number(row.enabled) === 1,
    frequency: row.frequency === "weekly" || row.frequency === "monthly" ? row.frequency : "daily",
    timeUtc: TIME.test(row.time_utc) ? row.time_utc : "02:00",
    weekday: Math.min(6, Math.max(0, Number(row.weekday) || 0)),
    dayOfMonth: Math.min(31, Math.max(1, Number(row.day_of_month) || 1)),
    scope: row.scope === "root" || row.scope === "subsites" || row.scope === "network" ? row.scope : "all",
    destination: row.destination === "ftp" || row.destination === "email" ? row.destination : "s3",
    nextRunAt: iso(row.next_run_at),
    lastJobId: row.last_job_id ? String(row.last_job_id) : null,
    lastStartedAt: iso(row.last_started_at),
    lastFinishedAt: iso(row.last_finished_at),
    lastStatus: row.last_status ? String(row.last_status) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    passphraseSet: Boolean(row.passphrase_ciphertext),
  };
}

export function nextBackupRun(input: BackupScheduleInput, after = new Date()): Date {
  const match = TIME.exec(input.timeUtc);
  if (!match) throw new Error("Backup time must use HH:mm UTC");
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  for (let offset = 0; offset < 370; offset += 1) {
    const day = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate() + offset, hour, minute));
    if (day.getTime() <= after.getTime()) continue;
    if (input.frequency === "weekly" && day.getUTCDay() !== input.weekday) continue;
    if (input.frequency === "monthly") {
      const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
      if (day.getUTCDate() !== Math.min(input.dayOfMonth, last)) continue;
    }
    return day;
  }
  throw new Error("Could not calculate the next automatic backup");
}

async function rowForSite(db: Pick<DbClient, "query">, siteId: string): Promise<ScheduleRow | undefined> {
  return (await db.query<ScheduleRow>("SELECT * FROM backup_schedules WHERE site_id = ? LIMIT 1", [siteId]))[0];
}

export async function backupScheduleSettings(siteId: string): Promise<BackupScheduleState> {
  return state(await rowForSite(await getControlDb(), siteId));
}

export async function saveBackupSchedule(siteId: string, update: BackupScheduleUpdate): Promise<BackupScheduleState> {
  const { passphrase, ...input } = update;
  if (!TIME.test(input.timeUtc)) throw new Error("Backup time must use HH:mm UTC");
  const db = await getControlDb();
  const stored = (await rowForSite(db, siteId))?.passphrase_ciphertext ?? null;
  const cipher = passphrase ? encryptSecret(assertPassphrase(passphrase)) : stored;
  if (input.enabled && !cipher) throw new Error("Set a backup passphrase before turning on automatic backups");
  const next = input.enabled ? nextBackupRun(input) : null;
  const stamp = new Date();
  const values: Array<string | number | boolean | null> = [
    input.enabled,
    input.frequency,
    input.timeUtc,
    input.weekday,
    input.dayOfMonth,
    input.scope,
    input.destination,
    next ? sqlTime(next.getTime()) : null,
    cipher,
    sqlTime(stamp.getTime()),
    siteId,
  ];
  /** Saving acknowledges the last failure: its error described the settings being replaced. */
  const changed = await db.execute(
    `UPDATE backup_schedules SET enabled = ?, frequency = ?, time_utc = ?, weekday = ?, day_of_month = ?,
       scope = ?, destination = ?, next_run_at = ?, passphrase_ciphertext = ?, updated_at = ?,
       last_error = NULL, last_status = CASE WHEN last_status = 'failed' THEN NULL ELSE last_status END
       WHERE site_id = ?`,
    values,
  );
  if (changed === 0) {
    await db.run(
      `INSERT INTO backup_schedules
       (site_id, enabled, frequency, time_utc, weekday, day_of_month, scope, destination, next_run_at, passphrase_ciphertext, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [siteId, ...values.slice(0, 10)],
    );
  }
  if (!input.enabled) await pruneDisabledScheduleRuns(db, siteId).catch(() => undefined);
  return backupScheduleSettings(siteId);
}

async function artifactsForRun(siteId: string, settings: BackupScheduleInput): Promise<BackupArtifact[]> {
  const stored = (await rowForSite(await getControlDb(), siteId))?.passphrase_ciphertext;
  const passphrase = decryptSecret(stored ?? "");
  if (!passphrase) throw new Error(NO_PASSPHRASE);
  const options = {
    passphrase,
    createdAt: new Date().toISOString(),
    databaseDriver: (process.env.DB_DRIVER ?? "postgres") as "postgres" | "mysql" | "mariadb",
    coreVersion: getJustflowsVersion(),
  };
  if (settings.scope === "network") return [await buildNetworkBackup(siteId, options)];
  const artifacts: BackupArtifact[] = [];
  if (settings.scope === "root" || settings.scope === "all") {
    artifacts.push(await buildSiteBackup(siteId, options, "root"));
  }
  if (settings.scope === "subsites" || settings.scope === "all") {
    const subsites = await buildSubsiteBackups(siteId, options).catch((error) => {
      if (error instanceof Error && error.message === "This workspace has no subsites to back up" && settings.scope === "all") return [];
      throw error;
    });
    artifacts.push(...subsites);
  }
  return artifacts;
}

async function runAutomaticBackup(row: JobQueueRow): Promise<QueuedJobResult> {
  const payload = row.payload as (Partial<BackupScheduleInput> & { manual?: boolean }) | undefined;
  const siteId = row.siteId;
  if (!siteId || !payload) return { success: false, message: "Automatic backup job has no site or schedule", final: true };
  const current = await rowForSite(await getControlDb(), siteId);
  /**
   * A scheduled run queued before the schedule was turned off, or retried
   * after, has nothing to do; "Run now" runs whatever the schedule says.
   */
  if (!payload.manual && !state(current).enabled) {
    return { success: true, message: "Skipped: automatic backups are off" };
  }
  const settings = state({
    site_id: siteId,
    enabled: true,
    frequency: String(payload.frequency ?? "daily"),
    time_utc: String(payload.timeUtc ?? "02:00"),
    weekday: Number(payload.weekday ?? 1),
    day_of_month: Number(payload.dayOfMonth ?? 1),
    scope: String(payload.scope ?? "all"),
    destination: String(payload.destination ?? "s3"),
    next_run_at: null,
    last_job_id: row.id,
    last_started_at: null,
    last_finished_at: null,
    last_status: null,
    last_error: null,
  });
  const db = await getControlDb();
  await db.run(
    "UPDATE backup_schedules SET last_started_at = ?, last_status = 'running', last_error = NULL, updated_at = ? WHERE site_id = ?",
    [sqlTime(Date.now()), sqlTime(Date.now()), siteId],
  );
  try {
    const artifacts = await artifactsForRun(siteId, settings);
    for (const artifact of artifacts) {
      await deliverBackup(siteId, settings.destination, artifact.filename, artifact.archive);
    }
    await db.run(
      "UPDATE backup_schedules SET last_finished_at = ?, last_status = 'done', last_error = NULL, updated_at = ? WHERE site_id = ?",
      [sqlTime(Date.now()), sqlTime(Date.now()), siteId],
    );
    return { success: true, message: `${artifacts.length} backup file${artifacts.length === 1 ? "" : "s"} delivered` };
  } catch (error) {
    const message = (error instanceof Error ? error.message : "Automatic backup failed").slice(0, 2000);
    await db.run(
      "UPDATE backup_schedules SET last_finished_at = ?, last_status = 'failed', last_error = ?, updated_at = ? WHERE site_id = ?",
      [sqlTime(Date.now()), message, sqlTime(Date.now()), siteId],
    );
    /** Retrying cannot add a passphrase, so that failure gets no further attempts. */
    return { success: false, message, final: message === NO_PASSPHRASE };
  }
}

/** `manual` marks a "Run now" run, which runs even while the schedule is off. */
export async function enqueueAutomaticBackup(siteId: string, input?: BackupScheduleInput, options: { manual?: boolean } = {}): Promise<string> {
  const settings = input ?? (await backupScheduleSettings(siteId));
  return getDurableJobQueue().enqueue(AUTOMATIC_BACKUP_JOB, {
    siteId,
    payload: { ...settings, manual: options.manual === true },
    maxAttempts: 3,
  });
}

/**
 * Drop the queued and failed scheduled runs of sites whose automatic backups
 * are off (or of one site): they would only be skipped, and a failure left
 * from before describes settings that no longer apply. A "Run now" run stays,
 * since the operator started it.
 */
export async function pruneDisabledScheduleRuns(db: Pick<DbClient, "query" | "run">, siteId?: string): Promise<number> {
  const rows = await db.query<{ id: string; payload: unknown }>(
    `SELECT q.id, q.payload FROM job_queue q
     LEFT JOIN backup_schedules b ON b.site_id = q.site_id
     WHERE q.job_name = ? AND q.status IN ('queued', 'failed') AND (b.enabled IS NULL OR b.enabled = ?)${siteId ? " AND q.site_id = ?" : ""}
     LIMIT 200`,
    siteId ? [AUTOMATIC_BACKUP_JOB, false, siteId] : [AUTOMATIC_BACKUP_JOB, false],
  );
  let removed = 0;
  for (const row of rows) {
    let manual = false;
    try {
      const payload = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
      manual = Boolean(payload && typeof payload === "object" && (payload as { manual?: unknown }).manual === true);
    } catch {
      manual = false;
    }
    if (manual) continue;
    await db.run("DELETE FROM job_queue WHERE id = ? AND status IN ('queued', 'failed')", [String(row.id)]);
    removed += 1;
  }
  return removed;
}

async function scanDueBackups(): Promise<{ success: boolean; message: string }> {
  const db = await getControlDb();
  const now = Date.now();
  await pruneDisabledScheduleRuns(db).catch(() => undefined);
  const due = await db.query<ScheduleRow>(
    "SELECT * FROM backup_schedules WHERE enabled = ? AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at LIMIT 20",
    [true, sqlTime(now)],
  );
  let queued = 0;
  for (const row of due) {
    const settings = state(row);
    const next = nextBackupRun(settings, new Date(now));
    const claimed = await db.execute(
      "UPDATE backup_schedules SET next_run_at = ?, updated_at = ? WHERE site_id = ? AND enabled = ? AND next_run_at <= ?",
      [sqlTime(next.getTime()), sqlTime(now), row.site_id, true, sqlTime(now)],
    );
    if (claimed === 0) continue;
    try {
      const id = await enqueueAutomaticBackup(row.site_id, settings);
      await db.run(
        "UPDATE backup_schedules SET last_job_id = ?, last_status = 'queued', last_error = NULL, updated_at = ? WHERE site_id = ?",
        [id, sqlTime(Date.now()), row.site_id],
      );
      queued += 1;
    } catch (error) {
      await db.run(
        "UPDATE backup_schedules SET last_status = 'failed', last_error = ?, updated_at = ? WHERE site_id = ?",
        [(error instanceof Error ? error.message : "Could not enqueue automatic backup").slice(0, 2000), sqlTime(Date.now()), row.site_id],
      );
    }
  }
  return { success: true, message: `${queued} automatic backup${queued === 1 ? "" : "s"} queued` };
}

let started = false;

export function startScheduledBackupJobs(): void {
  if (started) return;
  started = true;
  /** Network backups of large installations can take longer than the queue's default deadline. */
  getDurableJobQueue().register(AUTOMATIC_BACKUP_JOB, { maxAttempts: 3, timeoutMs: 6 * 60 * 60_000, run: runAutomaticBackup });
  registerCoreJob({ name: AUTOMATIC_BACKUP_SCAN_JOB, schedule: "* * * * *", handler: scanDueBackups });
  registerCoreJob({
    name: "backup.job-cleanup",
    schedule: "* * * * *",
    handler: async () => {
      const { cleanupBackupJobs } = await import("./backup-jobs.js");
      await cleanupBackupJobs();
      return { success: true, message: "Backup jobs checked" };
    },
  });
}

export async function automaticBackupHealth(): Promise<BackupScheduleState & { siteId: string | null }> {
  const db = await getControlDb();
  const siteId = await installationRootSiteId(db).catch(() => null);
  if (!siteId) return { ...defaults(), siteId: null };
  return { ...(await backupScheduleSettings(siteId)), siteId };
}
