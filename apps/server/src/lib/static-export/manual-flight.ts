// SPDX-License-Identifier: MIT

import { randomUUID } from "node:crypto";
import {
  reserveStaticExportAction,
  staticExportCooldownMessage,
} from "./action-cooldown.js";

/**
 * One operator-started export or clear at a time in this process.
 *
 * The slot is a single reference, not a map of every website, so the number of
 * websites on the installation does not change how much memory this holds.
 * Finished jobs are kept only so the screen that started one can read its log,
 * and only the latest job per website, capped at {@link MAX_JOBS}.
 * Auto-rebuild does not take this slot: publishing still refreshes pages.
 */

const MAX_JOBS = 100;
const MAX_LOG_LINES = 400;

export interface ManualExportJob {
  id: string;
  siteId: string;
  state: "running" | "completed" | "failed";
  log: string[];
  error?: string;
  /** Present once the run has finished. The status poll reads it. */
  summary?: unknown;
}

const jobs = new Map<string, ManualExportJob>();
let slot: ManualExportJob | null = null;

export function manualExportBusy(): boolean {
  return slot != null;
}

export function manualExportJob(siteId: string): ManualExportJob | null {
  return jobs.get(siteId) ?? null;
}

export function pushExportLog(job: ManualExportJob, line: string): void {
  if (job.log.length < MAX_LOG_LINES) job.log.push(line);
}

/** Take the process slot. The caller reserves the per-website cooldown next. */
export function beginManualExport(siteId: string): ManualExportJob | null {
  if (slot) return null;
  const job: ManualExportJob = { id: randomUUID(), siteId, state: "running", log: [] };
  if (!jobs.has(siteId) && jobs.size >= MAX_JOBS) {
    const oldest = jobs.keys().next().value;
    if (oldest) jobs.delete(oldest);
  }
  jobs.set(siteId, job);
  slot = job;
  return job;
}

/** Drop a slot that was taken but will not run (cooldown, or startup failure). */
export function abortManualExport(job: ManualExportJob): void {
  if (slot === job) slot = null;
  if (jobs.get(job.siteId) === job) jobs.delete(job.siteId);
}

/** Release the slot when `run` settles. The job record stays for the status poll. */
/** Drop the slot and remembered jobs. Tests use this so one file cannot leak into the next. */
export function resetManualExportState(): void {
  slot = null;
  jobs.clear();
}

export function watchManualExport(job: ManualExportJob, run: Promise<unknown>): void {
  void run.finally(() => {
    if (slot === job) slot = null;
  });
}

export type ManualExportClaim =
  | { ok: true; job: ManualExportJob }
  | { ok: false; status: 409 | 429; error: string; retryAfterSeconds?: number };

/**
 * Take the process slot and the per-website cooldown together.
 * A website that is already inside the window releases the slot again, so a
 * refused click does not block every other website.
 */
export async function claimManualExport(siteId: string): Promise<ManualExportClaim> {
  const job = beginManualExport(siteId);
  if (!job) return { ok: false, status: 409, error: "An export is already running." };
  try {
    const reserved = await reserveStaticExportAction(siteId);
    if (!reserved.ok) {
      abortManualExport(job);
      return {
        ok: false,
        status: 429,
        error: staticExportCooldownMessage(reserved.retryAfterSeconds),
        retryAfterSeconds: reserved.retryAfterSeconds,
      };
    }
    return { ok: true, job };
  } catch (error) {
    abortManualExport(job);
    throw error;
  }
}
