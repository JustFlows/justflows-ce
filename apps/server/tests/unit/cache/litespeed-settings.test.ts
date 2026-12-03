// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  PerformanceSettingsBodySchema,
  performanceToEnvUpdates,
  type PerformanceSettings,
} from "../../../src/lib/cache/performance-settings.js";
import { checkLiteSpeed } from "../../../src/lib/runtime/health-checks.js";

const BASE: PerformanceSettings = {
  cache: { enabled: false, driver: "memory", ttlSeconds: 300 },
  gzip: { enabled: false, level: 6, minBytes: 1024 },
  browserCache: { enabled: false, htmlMaxAge: 60, staticMaxAge: 86400, staleWhileRevalidate: 300 },
  revalidate: {
    enabled: false,
    objects: { pages: true, content: true, menus: true, theme: true, cssProviders: true, site: true },
  },
} as PerformanceSettings;

describe("LiteSpeed Cache in the Performance suite", () => {
  it("writes the switch and lifetime to .env", () => {
    const updates = performanceToEnvUpdates({ ...BASE, liteSpeed: { enabled: true, ttlSeconds: 900 } });
    expect(updates).toMatchObject({ JF_LSCACHE_ENABLED: "1", JF_LSCACHE_TTL: "900" });
  });

  it("leaves the stored LiteSpeed settings alone when a client does not send them", () => {
    expect(PerformanceSettingsBodySchema.safeParse(BASE).success).toBe(true);
    const updates = performanceToEnvUpdates(BASE);
    expect(updates).not.toHaveProperty("JF_LSCACHE_ENABLED");
    expect(updates).not.toHaveProperty("JF_LSCACHE_TTL");
  });

  it("rejects a lifetime outside 1 s to 7 days", () => {
    expect(PerformanceSettingsBodySchema.safeParse({ ...BASE, liteSpeed: { enabled: true, ttlSeconds: 0 } }).success).toBe(false);
    expect(PerformanceSettingsBodySchema.safeParse({ ...BASE, liteSpeed: { enabled: true, ttlSeconds: 604_801 } }).success).toBe(false);
  });
});

describe("LiteSpeed health check", () => {
  it("is ok and says so when LiteSpeed is not in front", () => {
    expect(checkLiteSpeed({}, "node")).toEqual({ name: "LiteSpeed", status: "ok", message: "Not detected" });
  });

  it("warns when LSCache is switched on without LiteSpeed", () => {
    const check = checkLiteSpeed({ JF_LSCACHE_ENABLED: "1" }, "node");
    expect(check.status).toBe("warn");
    expect(check.message).toContain("JF_LITESPEED=1");
  });

  it("names how LiteSpeed was found and whether LSCache is on", () => {
    expect(checkLiteSpeed({}, "lsnode:/app").message).toBe("Detected (LiteSpeed Node runtime). LSCache off");
    expect(checkLiteSpeed({ JF_LITESPEED: "1", JF_LSCACHE_ENABLED: "1", JF_LSCACHE_TTL: "120" }, "node").message)
      .toBe("Detected (JF_LITESPEED=1). LSCache on, 120s");
  });
});
