import { render } from "../../../helpers/render";
import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "@components/SessionProvider";
import StorageSettingsPage from "../../../../src/pages/admin/settings/StorageSettingsPage";

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

function storageState(overrides: Record<string, unknown> = {}) {
  return {
    root: false,
    ownStorageAllowed: true,
    source: "environment",
    publicEnvironmentBucket: false,
    connection: null,
    copying: 0,
    files: { used: 0, limit: null },
    bytes: { used: 0, limit: null },
    ...overrides,
  };
}

function mockFetch(state: Record<string, unknown>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonResponse({ id: "self", email: "self@example.com", role: "administrator" });
      if (path === "/api/storage") return jsonResponse(state);
      return jsonResponse({});
    }),
  );
}

function renderPage() {
  return render(
    <SessionProvider>
      <StorageSettingsPage />
    </SessionProvider>,
  );
}

describe("Storage settings on a website", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not name the installation bucket or driver", async () => {
    mockFetch(storageState());
    renderPage();

    expect(await screen.findByText("The platform's storage.")).toBeInTheDocument();
    expect(screen.queryByText(/STORAGE_DRIVER/)).not.toBeInTheDocument();
    expect(screen.queryByText(/installation's S3 bucket/)).not.toBeInTheDocument();
  });

  it("does not name the server disk or a public installation bucket", async () => {
    mockFetch(storageState({ source: "local", publicEnvironmentBucket: true }));
    renderPage();

    expect(await screen.findByText("The platform's storage.")).toBeInTheDocument();
    expect(screen.queryByText(/server's disk/)).not.toBeInTheDocument();
    expect(screen.queryByText(/STORAGE_S3_PUBLIC_URL/)).not.toBeInTheDocument();
  });

  it("says when this website uses its own connection", async () => {
    mockFetch(storageState({ source: "site" }));
    renderPage();

    expect(await screen.findByText("This site's own storage connection.")).toBeInTheDocument();
  });
});

describe("Storage settings on the installation root", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the installation bucket", async () => {
    mockFetch(storageState({ root: true, ownStorageAllowed: true, source: "environment" }));
    renderPage();

    expect(await screen.findByText("The installation's S3 bucket (STORAGE_DRIVER=s3), in a private folder.")).toBeInTheDocument();
  });
});
