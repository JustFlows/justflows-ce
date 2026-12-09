import { act, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginPanelCards, type PluginPanel } from "../../src/components/PluginPanels";
import { I18nProvider } from "../../src/i18n/I18nProvider";

const top: PluginPanel = { pluginId: "acme.review", id: "verify", title: "Verify your workspace", app: "verify", placement: "top" };
const plain: PluginPanel = { pluginId: "acme.shop", id: "today", title: "Today", app: "dashboard" };

function renderCards(panels: PluginPanel[]) {
  return render(
    <MemoryRouter>
      <I18nProvider>
        <PluginPanelCards panels={panels} surface="card" />
      </I18nProvider>
    </MemoryRouter>,
  );
}

/** What the admin bridge posts for `bridge.setVisible(visible)` from the frame titled `title`. */
function setVisible(container: HTMLElement, title: string, visible: boolean) {
  const frame = container.querySelector(`iframe[title="${title}"]`) as HTMLIFrameElement;
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", { data: { source: "justflows-admin-plugin", type: "visibility", visible }, origin: window.location.origin, source: frame.contentWindow }),
    );
  });
}

const card = (container: HTMLElement, title: string) => container.querySelector(`iframe[title="${title}"]`)!.closest("section")!;

describe("PluginPanelCards visibility", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response)));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a top card hidden until its app shows it, and hides it again on request", () => {
    const { container } = renderCards([top, plain]);
    expect(card(container, "Verify your workspace")).toHaveClass("jf-plugin-panel--hidden");
    expect(card(container, "Today")).not.toHaveClass("jf-plugin-panel--hidden");
    setVisible(container, "Verify your workspace", true);
    expect(card(container, "Verify your workspace")).not.toHaveClass("jf-plugin-panel--hidden");
    setVisible(container, "Verify your workspace", false);
    expect(card(container, "Verify your workspace")).toHaveClass("jf-plugin-panel--hidden");
  });

  it("lets any card hide itself, and only that card", () => {
    const { container } = renderCards([top, plain]);
    setVisible(container, "Today", false);
    expect(card(container, "Today")).toHaveClass("jf-plugin-panel--hidden");
    expect(card(container, "Verify your workspace")).toHaveClass("jf-plugin-panel--hidden");
  });
});
