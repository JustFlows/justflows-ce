// SPDX-License-Identifier: MIT
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "@components/SessionProvider";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import UpdatesPage from "../../../../src/pages/admin/system/UpdatesPage";

function jsonResponse(body: unknown): Promise<Response> {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);
}

function mockFetch(mode: "app" | "image"): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me")
        return jsonResponse({ id: "self", email: "self@example.com", role: "administrator" });
      if (path === "/api/updates") {
        return jsonResponse({
          currentVersion: "1.0.0",
          updates: [
            {
              id: "justflows",
              name: "Justflows",
              type: "core",
              currentVersion: "1.0.0",
              availableVersion: "1.1.0",
              autoUpdatable: true,
            },
          ],
          autoUpdate: { enabled: false, available: mode === "app", maxScope: "minor" },
          coreUpdates: { mode },
        });
      }
      if (path === "/api/updates/status")
        return jsonResponse({ running: false, phase: "done", steps: [], log: [] });
      return jsonResponse({});
    }),
  );
}

function renderPage() {
  return render(
    <SessionProvider>
      <I18nProvider>
        <UpdatesPage />
      </I18nProvider>
    </SessionProvider>,
  );
}

describe("UpdatesPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("offers in-place updates on a normal installation", async () => {
    mockFetch("app");
    renderPage();
    expect(await screen.findByRole("button", { name: "Update to v1.1.0" })).toBeInTheDocument();
    expect(screen.getByText("Upload Justflows update")).toBeInTheDocument();
    expect(screen.queryByText("Updates come with the Docker image")).not.toBeInTheDocument();
    /** Automatic updates name the installed major line, not a fixed 0.x. */
    expect(screen.getByText("1.x")).toBeInTheDocument();
    expect(screen.getByText("v1.x.y")).toBeInTheDocument();
  });

  /** In a container an in-place update fails and would be lost; the page says how to update instead. */
  it("shows how to update the image instead of in-place controls on an image-managed installation", async () => {
    mockFetch("image");
    renderPage();
    expect(await screen.findByText("Updates come with the Docker image")).toBeInTheDocument();
    expect(screen.getByText("Update by rebuilding the Docker image")).toBeInTheDocument();
    expect(screen.getByText(/docker compose .* up -d --build/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Update to v1.1.0" })).not.toBeInTheDocument();
    expect(screen.queryByText("Upload Justflows update")).not.toBeInTheDocument();
    expect(screen.queryByText("Automatic updates")).not.toBeInTheDocument();
  });

  /** While the app restarts after an update, the log names the plugin it is still waiting on. */
  it("logs the plugin a restarting app is waiting on", async () => {
    let statusCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const path = String(input);
        if (path === "/api/auth/me")
          return jsonResponse({ id: "self", email: "self@example.com", role: "administrator" });
        if (path === "/api/updates/status") {
          statusCalls += 1;
          if (statusCalls === 1) return jsonResponse({ running: true, phase: "applying", steps: [], log: [] });
          return Promise.resolve({
            ok: false,
            status: 503,
            json: async () => ({ ok: false, error: "starting", boot: { phase: "plugins", pluginId: "acme.reader", seconds: 7 } }),
          } as Response);
        }
        return jsonResponse({ currentVersion: "1.0.0", updates: [], autoUpdate: { enabled: false, available: true, maxScope: "minor" }, coreUpdates: { mode: "app" } });
      }),
    );
    renderPage();
    expect(
      await screen.findByText(/Still starting: waiting for plugin acme\.reader \(7s\)/, undefined, { timeout: 4000 }),
    ).toBeInTheDocument();
  });
});
