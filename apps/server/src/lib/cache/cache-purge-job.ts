// SPDX-License-Identifier: MIT

import { registerCoreJob } from "../jobs/core-jobs.js";
import { getJfCache } from "./jf-cache.js";

/**
 * Expired cache entries are otherwise removed only when their key is read
 * again, so keys nobody asks for (old URLs, retired layouts) piled up on disk.
 * Plugin stores expire entries themselves and report nothing here.
 */
export function startCachePurgeJob(): void {
  registerCoreJob({
    name: "cache.purge-expired",
    schedule: "17 * * * *",
    handler: async () => {
      const cache = getJfCache();
      if (!cache.enabled) return { success: true, message: "Cache is off" };
      const removed = await cache.purgeExpired();
      return { success: true, message: `Removed ${removed} expired cache entries` };
    },
  });
}
