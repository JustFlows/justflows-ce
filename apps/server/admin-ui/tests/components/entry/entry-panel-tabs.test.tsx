// SPDX-License-Identifier: MIT
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../../src/i18n/I18nProvider";
import { EntryPanel } from "../../../src/components/entry/EntryPanel";
import type { EntryDraft } from "../../../src/components/entry/useEntryDraft";

vi.mock("../../../src/components/PluginMenuProvider", () => ({
  usePluginMenuItems: () => [
    {
      pluginId: "justflows.shop",
      id: "product",
      label: "Product",
      path: "/admin/plugins/justflows.shop/product",
      icon: "bag",
      domain: "plugin",
      contentType: "product",
      adminAppUrl: "/ext/justflows.shop/admin/product.html",
    },
  ],
}));

const product = { id: "p1", type: "product", title: "Linen napkin set", slug: "linen-napkin-set", status: "draft", version: 1, fields: {} };

function draftStub(): EntryDraft {
  return {
    item: product,
    saving: "idle",
    dirty: false,
    update: vi.fn(),
    setError: vi.fn(),
    registerSideSave: vi.fn(() => () => {}),
    setSideDirty: vi.fn(),
  } as unknown as EntryDraft;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response));
});
afterEach(() => vi.unstubAllGlobals());

describe("EntryPanel with a plugin screen", () => {
  it("opens the plugin's own tab first, registers its save, and keeps settings one tab away", () => {
    const draft = draftStub();
    const { container } = render(
      <MemoryRouter>
        <I18nProvider>
          <EntryPanel draft={draft} item={product} type={null} />
        </I18nProvider>
      </MemoryRouter>,
    );
    const productTab = screen.getByRole("tab", { name: "Product" });
    expect(productTab).toHaveAttribute("aria-selected", "true");
    expect(container.querySelector(".jf-entry--wide")).not.toBeNull();
    expect(screen.getByLabelText("Title", { selector: "input" })).not.toBeVisible();
    expect(vi.mocked(draft.registerSideSave)).toHaveBeenCalledWith("plugin:justflows.shop/product", expect.any(Function));

    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByLabelText("Title", { selector: "input" })).toBeVisible();
    expect(container.querySelector(".jf-entry--wide")).toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
  });
});
