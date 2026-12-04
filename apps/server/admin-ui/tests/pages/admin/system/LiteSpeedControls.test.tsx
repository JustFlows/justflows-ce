// SPDX-License-Identifier: MIT
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SessionProvider } from "@components/SessionProvider";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import ToolsPage from "../../../../src/pages/admin/system/ToolsPage";
import HealthPage from "../../../../src/pages/admin/system/HealthPage";

function jsonResponse(body: unknown): Promise<Response> {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);
}

function performanceSettings(detected: boolean) {
  return {
    settings: {
      cache: { enabled: false, driver: "filesystem", ttlSeconds: 300, dir: "", defaultDir: "./.cache" },
      gzip: { enabled: false, level: 6, minBytes: 1024 },
      browserCache: { enabled: false, htmlMaxAge: 60, staticMaxAge: 86400, staleWhileRevalidate: 300 },
      revalidate: { enabled: false, objects: { pages: true, content: true, menus: true, theme: true, cssProviders: true, site: true } },
      liteSpeed: { enabled: true, ttlSeconds: 900 },
    },
    runtime: {
      active: false, driver: "filesystem", ttlSeconds: 300, gzip: false, browserCache: false, revalidate: false,
      liteSpeed: { detected, source: detected ? "lsnode" : null, active: detected },
    },
    stores: [],
    envPath: "/srv/justflows/.env",
  };
}

const PERFORMANCE_STATS = {
  enabled: false,
  gzip: { enabled: false, level: 6, minBytes: 1024 },
  browserCache: { enabled: false, htmlMaxAge: 60, staticMaxAge: 86400, staleWhileRevalidate: 300 },
  stats: { hits: 0, misses: 0, sets: 0, deletes: 0, invalidations: 0, clears: 0, hitRate: null },
  storage: { keyCount: 0, totalBytes: 0, sampleKeys: [] },
};

function diagnostics(liteSpeed: unknown) {
  return {
    generatedAt: new Date().toISOString(),
    runtime: {
      justflowsVersion: "1.1.0", nodeVersion: "v24.0.0", mode: "production", uptimeSeconds: 60,
      memory: { rssBytes: 1, heapUsedBytes: 1, heapTotalBytes: 2, systemUsedBytes: 1, systemTotalBytes: 2 },
      debug: { enabled: false, expiresAt: null }, warnings: [],
    },
    database: { driver: "sqlite", connected: true, latencyMs: 1, migrations: { applied: 1, current: true, pending: [] } },
    cache: { enabled: false, stats: { hits: 0, misses: 0, hitRate: null }, liteSpeed },
    extensions: { plugins: [], themes: [] },
    hooks: { totals: { handlers: 0, runs: 0, errors: 0, disabled: 0 }, handlers: [] },
    jobs: { running: true, items: [] },
    automaticBackups: {
      siteId: null, enabled: false, frequency: "daily", timeUtc: "03:00", scope: "root", destination: "ftp",
      nextRunAt: null, lastStartedAt: null, lastFinishedAt: null, lastStatus: null, lastError: null,
    },
    pluginChecks: [], errors: [], traces: [],
  };
}

function mockFetch(routes: Record<string, unknown>): void {
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/auth/me") {
      return jsonResponse({ id: "self", email: "self@example.com", role: "administrator", installationRoot: true });
    }
    return jsonResponse(routes[path] ?? {});
  }));
}

function renderWithProviders(node: React.ReactNode) {
  return render(
    <MemoryRouter>
      <SessionProvider>
        <I18nProvider>{node}</I18nProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("LiteSpeed Cache in Tools → Performance suite", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the LSCache switch when LiteSpeed is in front", async () => {
    mockFetch({ "/api/performance/settings": performanceSettings(true), "/api/performance/stats": PERFORMANCE_STATS });
    renderWithProviders(<ToolsPage />);
    expect(await screen.findByRole("heading", { name: "LiteSpeed Cache" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Keep public pages in the LiteSpeed cache" })).toBeChecked();
    expect(screen.getByLabelText("Page lifetime (seconds)")).toHaveValue(900);
  });

  it("hides the LSCache switch when LiteSpeed is not detected", async () => {
    mockFetch({ "/api/performance/settings": performanceSettings(false), "/api/performance/stats": PERFORMANCE_STATS });
    renderWithProviders(<ToolsPage />);
    expect(await screen.findByRole("heading", { name: "Browser cache" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "LiteSpeed Cache" })).toBeNull();
  });
});

describe("LiteSpeed in Admin → Health", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows how LiteSpeed was found and whether LSCache is on", async () => {
    mockFetch({ "/api/diagnostics": diagnostics({ detected: true, source: "lsnode", enabled: true, ttlSeconds: 600 }) });
    renderWithProviders(<HealthPage />);
    expect(await screen.findByText("LiteSpeed Node runtime")).toBeInTheDocument();
    expect(screen.getAllByText("LiteSpeed Cache on").length).toBeGreaterThan(0);
  });

  it("says LiteSpeed was not detected", async () => {
    mockFetch({ "/api/diagnostics": diagnostics({ detected: false, source: null, enabled: false, ttlSeconds: 600 }) });
    renderWithProviders(<HealthPage />);
    await waitFor(() => expect(screen.getByText("Not detected")).toBeInTheDocument());
  });
});
