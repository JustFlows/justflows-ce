// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  job: null as null | { name: string; schedule: string; handler: () => Promise<{ success: boolean; message: string }> },
  enabled: true,
  purge: vi.fn(async () => 3),
}));

vi.mock("../../../src/lib/jobs/core-jobs.js", () => ({
  registerCoreJob: (def: typeof state.job) => { state.job = def; },
}));
vi.mock("../../../src/lib/cache/jf-cache.js", () => ({
  getJfCache: () => ({ enabled: state.enabled, purgeExpired: state.purge }),
}));

import { startCachePurgeJob } from "../../../src/lib/cache/cache-purge-job.js";

describe("cache purge job", () => {
  it("runs hourly and reports what it removed, and does nothing while the cache is off", async () => {
    startCachePurgeJob();
    expect(state.job).toMatchObject({ name: "cache.purge-expired", schedule: "17 * * * *" });
    await expect(state.job!.handler()).resolves.toEqual({ success: true, message: "Removed 3 expired cache entries" });
    state.enabled = false;
    await expect(state.job!.handler()).resolves.toEqual({ success: true, message: "Cache is off" });
    expect(state.purge).toHaveBeenCalledTimes(1);
  });
});
