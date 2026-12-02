import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PluginPanelFrame, { PANEL_READY_TIMEOUT_MS } from "../../src/components/PluginPanelFrame";
import { I18nProvider } from "../../src/i18n/I18nProvider";

function renderFrame() {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <PluginPanelFrame pluginId="justflows.shop" app="orders" target={{}} title="Orders" surface="card" />
      </I18nProvider>
    </MemoryRouter>,
  );
}

/** What the admin bridge posts when the plugin's app calls `bridge.ready()`. */
function sayReady(frame: HTMLIFrameElement) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", { data: { source: "justflows-admin-plugin", type: "ready" }, origin: window.location.origin, source: frame.contentWindow }),
    );
  });
}

describe("PluginPanelFrame", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response)));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("says it is loading until the plugin's app is ready", () => {
    const { container } = renderFrame();
    expect(screen.getByRole("status")).toHaveTextContent("Loading Orders…");
    const frame = container.querySelector("iframe")!;
    expect(frame.style.visibility).toBe("hidden");
    sayReady(frame);
    expect(screen.queryByRole("status")).toBeNull();
    expect(frame.style.visibility).toBe("visible");
  });

  it("says the card could not be loaded when the app never answers, and tries again", () => {
    const { container } = renderFrame();
    act(() => {
      vi.advanceTimersByTime(PANEL_READY_TIMEOUT_MS);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Orders could not be loaded.");
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading Orders…");
    sayReady(container.querySelector("iframe")!);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
