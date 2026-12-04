// SPDX-License-Identifier: MIT

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({ action: () => () => undefined }),
}));

const tenant = vi.hoisted(() => ({
  siteId: "site-1",
}));

vi.mock("../../../src/lib/tenancy/context.js", () => ({
  getTenantContext: () => ({ siteId: tenant.siteId, hostname: "demo-site.localhost", rootSite: false }),
}));

const config = vi.hoisted(() => ({
  enabled: true,
  auto: true,
  mode: "full" as "full" | "on-demand",
  debounceMs: 10,
  outDir: "/tmp/demo-export",
}));

vi.mock("../../../src/lib/static-export/config.js", () => ({
  getStaticExportConfig: () => config,
}));

const manifest = vi.hoisted(() => ({
  current: null as { routes: unknown[]; assets: unknown[] } | null,
}));

vi.mock("../../../src/lib/static-export/manifest.js", () => ({
  readManifest: async () => manifest.current,
  manifestPath: (outDir: string) => `${outDir}/_static-export.json`,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    stat: async () => {
      const err = new Error("ENOENT") as NodeJS.ErrnoException;
      err.code = "ENOENT";
      throw err;
    },
  };
});

vi.mock("../../../src/lib/static-export/site-enabled.js", () => ({
  isCurrentSiteStaticExportEnabled: async () => true,
}));

const run = vi.hoisted(() => vi.fn(async () => ({ pages: 2, assets: 1, pruned: 0 })));

vi.mock("../../../src/lib/static-export/index.js", () => ({
  runStaticExport: run,
}));

const auto = await import("../../../src/lib/static-export/auto.js");

describe("initial static export", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    config.enabled = true;
    config.auto = true;
    config.mode = "full";
    config.debounceMs = 10;
    manifest.current = null;
    tenant.siteId = "site-1";
    run.mockClear();
    run.mockResolvedValue({ pages: 2, assets: 1, pruned: 0 });
    auto.resetStaticExportAutoState();
    auto.refreshStaticExportAutoRebuild();
  });

  afterEach(() => {
    auto.resetStaticExportAutoState();
    vi.useRealTimers();
  });

  it("builds a website that has never been exported", async () => {
    auto.noteUnexportedSite();
    await vi.runAllTimersAsync();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ mode: "incremental", trigger: "manual" }));
  });

  it("does not build a website that already has an export", async () => {
    manifest.current = { routes: [], assets: [] };
    auto.noteUnexportedSite();
    await vi.runAllTimersAsync();
    expect(run).not.toHaveBeenCalled();
  });

  it("schedules one build when the website is seen twice", async () => {
    auto.noteUnexportedSite();
    auto.noteUnexportedSite();
    await vi.runAllTimersAsync();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("stays idle in on-demand mode", async () => {
    config.mode = "on-demand";
    auto.refreshStaticExportAutoRebuild();
    auto.noteUnexportedSite();
    await vi.runAllTimersAsync();
    expect(run).not.toHaveBeenCalled();
  });
});
