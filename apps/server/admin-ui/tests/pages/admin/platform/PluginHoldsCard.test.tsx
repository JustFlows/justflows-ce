import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../../../../src/i18n/I18nProvider", () => ({ useT: () => ({ t: (key: string) => key, locale: "en" }) }));
import PluginHoldsCard, { decidingHolds } from "../../../../src/pages/admin/platform/PluginHoldsCard";

const hold = (tenantId: string, pluginId: string, effect: "hold" | "release" = "hold") => ({
  tenantId, pluginId, effect, startsAt: null, reason: null, actionPath: null, setBy: "plugin:justflows.kyc",
});

afterEach(() => vi.unstubAllGlobals());

describe("decidingHolds", () => {
  it("lets this workspace's row win over the every-workspace row", () => {
    const rows = decidingHolds({ root: false, inEffect: [], holds: [hold("*", "justflows.store"), hold("ws-a", "justflows.store", "release"), hold("*", "justflows.other")] }, "ws-a");
    expect(rows.map((row) => `${row.pluginId}:${row.tenantId}:${row.effect}`)).toEqual(["justflows.other:*:hold", "justflows.store:ws-a:release"]);
  });
});

describe("PluginHoldsCard", () => {
  it("lists which plugins are held here", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      root: false,
      holds: [hold("*", "justflows.store")],
      inEffect: [{ pluginId: "justflows.store" }],
    }))));
    render(<PluginHoldsCard workspaceId="ws-a" />);
    await waitFor(() => expect(screen.getByText("justflows.store")).toBeTruthy());
    expect(screen.getByText("platform.holds.heldNow")).toBeTruthy();
    expect(screen.getByText("platform.holds.everyWorkspace")).toBeTruthy();
  });

  it("says holds never apply to the platform's own workspace", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ root: true, holds: [], inEffect: [] }))));
    render(<PluginHoldsCard workspaceId="ws-root" />);
    await waitFor(() => expect(screen.getByText("platform.holds.root")).toBeTruthy());
  });
});
