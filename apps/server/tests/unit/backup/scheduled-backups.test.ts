// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobQueueRow } from "../../../src/lib/jobs/job-queue-db.js";

const SITE = "a3c97e7a-1d52-4237-9b7a-9de90700003a";

/** The site's `backup_schedules` row, and every status write to it. */
const db = vi.hoisted(() => ({
  schedule: null as Record<string, unknown> | null,
  writes: [] as string[],
  deliveryError: null as string | null,
  handler: null as ((row: JobQueueRow) => Promise<{ success: boolean; message?: string; final?: boolean }>) | null,
}));

vi.mock("../../../src/lib/database/db.js", () => ({
  getControlDb: async () => ({
    query: async () => (db.schedule ? [db.schedule] : []),
    run: async (sql: string) => void db.writes.push(sql),
  }),
}));
vi.mock("../../../src/lib/plugins/plugin-jobs.js", () => ({
  getDurableJobQueue: () => ({
    register: (_name: string, handler: { run: typeof db.handler }) => {
      db.handler = handler.run;
    },
  }),
}));
vi.mock("../../../src/lib/jobs/core-jobs.js", () => ({ registerCoreJob: () => undefined }));
vi.mock("../../../src/lib/security/secret-box.js", () => ({
  decryptSecret: (value: string) => value,
  encryptSecret: (value: string) => value,
}));
vi.mock("../../../src/lib/backup/workspace-backup.js", () => ({
  buildSiteBackup: async () => ({ filename: "site.jfbackup", archive: Buffer.from("x") }),
  buildSubsiteBackups: async () => [],
  buildNetworkBackup: async () => ({ filename: "network.jfbackup", archive: Buffer.from("x") }),
}));
vi.mock("../../../src/lib/backup/destinations.js", () => ({
  deliverBackup: async () => {
    if (db.deliveryError) throw new Error(db.deliveryError);
  },
}));

const { pruneDisabledScheduleRuns, startScheduledBackupJobs } = await import("../../../src/lib/backup/scheduled-backups.js");
startScheduledBackupJobs();

function job(payload: Record<string, unknown>): JobQueueRow {
  return {
    id: "job-1", jobName: "backup.automatic", siteId: SITE, payload, status: "running", attempts: 1, maxAttempts: 3,
    runAt: new Date(), lockedBy: "w", lockedUntil: null, lastError: null, createdAt: null, finishedAt: null,
  };
}

function schedule(enabled: boolean, passphrase: string | null): Record<string, unknown> {
  return {
    site_id: SITE, enabled, frequency: "daily", time_utc: "02:00", weekday: 1, day_of_month: 1, scope: "root",
    destination: "email", next_run_at: null, last_job_id: null, last_started_at: null, last_finished_at: null,
    last_status: null, last_error: null, passphrase_ciphertext: passphrase,
  };
}

beforeEach(() => {
  db.writes = [];
  db.deliveryError = null;
});

describe("automatic backup job", () => {
  it("skips a scheduled run once automatic backups are off, without touching the schedule's status", async () => {
    db.schedule = schedule(false, null);
    expect(await db.handler!(job({ scope: "root", destination: "email" }))).toMatchObject({ success: true });
    expect(db.writes).toEqual([]);
  });

  it("still runs \"Run now\" while the schedule is off", async () => {
    db.schedule = schedule(false, "secret phrase");
    expect(await db.handler!(job({ scope: "root", destination: "email", manual: true }))).toMatchObject({ success: true });
  });

  it("fails once, without retries, when no passphrase is stored", async () => {
    db.schedule = schedule(true, null);
    expect(await db.handler!(job({ scope: "root", destination: "email" }))).toEqual({
      success: false,
      message: "The automatic backup has no passphrase. Set one in Tools → Backup.",
      final: true,
    });
  });

  it("keeps retrying other failures", async () => {
    db.schedule = schedule(true, "secret phrase");
    db.deliveryError = "SMTP server unavailable";
    expect(await db.handler!(job({ scope: "root", destination: "email" }))).toEqual({
      success: false,
      message: "SMTP server unavailable",
      final: false,
    });
  });
});

describe("pruneDisabledScheduleRuns", () => {
  it("removes scheduled runs of a site whose automatic backups are off, and keeps \"Run now\" runs", async () => {
    const deleted: unknown[] = [];
    const queryParams: unknown[][] = [];
    const fake = {
      query: async (_sql: string, params: unknown[]) => {
        queryParams.push(params);
        return [
          { id: "old-scheduled", payload: JSON.stringify({ scope: "root" }) },
          { id: "run-now", payload: JSON.stringify({ scope: "root", manual: true }) },
          { id: "unreadable", payload: "{" },
        ];
      },
      run: async (_sql: string, params: unknown[]) => void deleted.push(params[0]),
    };
    expect(await pruneDisabledScheduleRuns(fake as never, SITE)).toBe(2);
    expect(deleted).toEqual(["old-scheduled", "unreadable"]);
    expect(queryParams[0]).toEqual(["backup.automatic", false, SITE]);
  });
});
