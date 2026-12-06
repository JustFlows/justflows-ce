import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import { PluginMenuProvider, parseHolds } from "@components/PluginMenuProvider";
import { SessionProvider } from "@components/SessionProvider";
import PluginHostPage from "../../../../src/pages/admin/extensions/PluginHostPage";
import { heldActionPath } from "../../../../src/pages/admin/extensions/PluginsPage";

function jsonResponse(body: unknown): Promise<Response> {
  return Promise.resolve({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body } as unknown as Response);
}

const storePage = {
  pluginId: "justflows.store",
  id: "orders",
  label: "Orders",
  path: "/admin/plugins/justflows.store/orders",
  icon: "🧾",
  domain: "commerce",
  adminAppUrl: "/ext/justflows.store/admin/orders.html",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseHolds", () => {
  it("keeps well-formed holds and drops an action path that leaves the site", () => {
    expect(parseHolds([
      { pluginId: "justflows.store", reason: "Verify", actionPath: "/admin/plugins/justflows.kyc" },
      { pluginId: "justflows.other", reason: null, actionPath: "//evil.example" },
      { pluginId: "Bad Id" },
      "nope",
    ])).toEqual([
      { pluginId: "justflows.store", reason: "Verify", actionPath: "/admin/plugins/justflows.kyc" },
      { pluginId: "justflows.other", reason: null, actionPath: null },
    ]);
    expect(parseHolds(undefined)).toEqual([]);
  });
});

describe("heldActionPath", () => {
  it("follows only same-site paths from a plugin_held answer", () => {
    expect(heldActionPath("/admin/plugins/justflows.kyc")).toBe("/admin/plugins/justflows.kyc");
    for (const bad of ["https://evil.example", "//evil.example", "/x\\y", "relative", null, 3]) expect(heldActionPath(bad)).toBeNull();
  });
});

describe("a held plugin's page", () => {
  it("shows why and where to go instead of loading the plugin", async () => {
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/api/auth/me")) return jsonResponse({ id: "u1", email: "admin@example.com", role: "administrator" });
      if (path.includes("/api/plugins/admin-menu")) {
        return jsonResponse({
          items: [storePage],
          holds: [{ pluginId: "justflows.store", reason: "Verify your account to use Shop.", actionPath: "/admin/plugins/justflows.kyc" }],
        });
      }
      return jsonResponse({});
    }));
    const { container } = render(
      <MemoryRouter initialEntries={[storePage.path]}>
        <I18nProvider><SessionProvider><PluginMenuProvider><PluginHostPage /></PluginMenuProvider></SessionProvider></I18nProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText("Verify your account to use Shop.")).toBeTruthy());
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByRole("link").getAttribute("href")).toContain("/admin/plugins/justflows.kyc");
  });
});
