// SPDX-License-Identifier: MIT
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../../src/i18n/I18nProvider";
import { Disclosure } from "../../../src/components/ui/Disclosure";
import { SplitButton } from "../../../src/components/ui/SplitButton";
import { editsAsForm } from "../../../src/components/entry/entry-data";
import { EntryPublishButton } from "../../../src/components/entry/EntryPublishButton";
import { useEntryDraft, type EntryDraft } from "../../../src/components/entry/useEntryDraft";
import ContentEditPage from "../../../src/pages/admin/content/ContentEditPage";
import { expectNoCriticalAxe } from "../../helpers/a11y";

const entry = {
  id: "e1",
  type: "post",
  title: "Rye is back",
  slug: "rye",
  status: "draft",
  version: 3,
  blocks: { version: 1, blocks: [] },
  fields: {},
};

function respond(status: number, body: unknown): Promise<Response> {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);
}

let calls: Array<{ url: string; method: string; body?: unknown }>;
let typeSettings: Record<string, unknown>;

beforeEach(() => {
  calls = [];
  typeSettings = { editor: "auto" };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/content/e1" && method === "PATCH") return respond(200, { ...entry, version: 4 });
      if (url === "/api/content/e1/publish") return respond(200, { ...entry, status: "published", version: 5 });
      if (url === "/api/content/e1") return respond(200, entry);
      if (url.startsWith("/api/content-types/")) return respond(200, { type: { label: "Post", fields: [], editor: typeSettings.editor === "blocks" ? "blocks" : "fields", settings: typeSettings } });
      return respond(200, {});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("Disclosure", () => {
  it("opens and closes its body and shows a summary while closed", async () => {
    const { container } = render(
      <I18nProvider>
        <Disclosure title="Translations" summary="English">
          <p>Body</p>
        </Disclosure>
      </I18nProvider>,
    );
    const toggle = screen.getByRole("button", { name: /Translations/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("English")).toBeInTheDocument();
    expect(screen.getByText("Body")).not.toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Body")).toBeVisible();
    await expectNoCriticalAxe(container);
  });
});

describe("SplitButton", () => {
  it("runs the main action, and opens a keyboard menu for the rest", async () => {
    const main = vi.fn();
    const save = vi.fn();
    const { container } = render(
      <SplitButton
        label="Publish"
        onClick={main}
        menuLabel="More publishing options"
        actions={[
          { id: "save", label: "Save draft", onSelect: save },
          { id: "unpublish", label: "Unpublish", onSelect: vi.fn(), disabled: true },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(main).toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: "More publishing options" });
    fireEvent.keyDown(toggle, { key: "ArrowDown" });
    const item = await screen.findByRole("menuitem", { name: "Save draft" });
    await waitFor(() => expect(item).toHaveFocus());
    expect(screen.queryByRole("menuitem", { name: "Unpublish" })).toBeNull();
    await expectNoCriticalAxe(container);
    fireEvent.keyDown(item, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("menuitem", { name: "Save draft" }));
    expect(save).toHaveBeenCalled();
  });
});

describe("editsAsForm", () => {
  it("keeps the form for Custom fields types and plugin-edited types, the canvas for the rest", () => {
    expect(editsAsForm("auto", 0)).toBe(false);
    expect(editsAsForm("blocks", 0)).toBe(false);
    expect(editsAsForm("fields", 0)).toBe(true);
    expect(editsAsForm("auto", 1)).toBe(true);
    expect(editsAsForm("blocks", 1)).toBe(false);
  });
});

/** Renders the publish button over a live draft, and hands the draft to the test. */
function DraftHarness({ onDraft }: { onDraft: (draft: EntryDraft) => void }) {
  const draft = useEntryDraft("e1");
  useEffect(() => {
    onDraft(draft);
  });
  return draft.item ? <EntryPublishButton draft={draft} item={draft.item} /> : null;
}

describe("useEntryDraft and EntryPublishButton", () => {
  it("saves the entry, then its side parts, then publishes", async () => {
    let draft: EntryDraft | null = null;
    render(
      <I18nProvider>
        <DraftHarness onDraft={(d) => (draft = d)} />
      </I18nProvider>,
    );
    const publish = await screen.findByRole("button", { name: "Publish" });
    const order: string[] = [];
    act(() => {
      draft!.registerSideSave("terms", async () => {
        order.push("terms:" + calls.filter((c) => c.method === "PATCH").length);
        return { ok: true };
      });
      draft!.update({ excerpt: "Back on the shelf" });
    });
    fireEvent.click(publish);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/publish"))).toBe(true));
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toMatchObject({ title: "Rye is back", excerpt: "Back on the shelf", source: "manual", expectedVersion: 3 });
    expect(order).toEqual(["terms:1"]);
    expect(calls.map((c) => c.url).indexOf("/api/content/e1/publish")).toBeGreaterThan(calls.findIndex((c) => c.method === "PATCH"));
  });

  it("does not publish when a side part refuses to save", async () => {
    let draft: EntryDraft | null = null;
    render(
      <I18nProvider>
        <DraftHarness onDraft={(d) => (draft = d)} />
      </I18nProvider>,
    );
    const publish = await screen.findByRole("button", { name: "Publish" });
    act(() => {
      draft!.registerSideSave("plugin", async () => ({ ok: false, error: "Price is required" }));
    });
    fireEvent.click(publish);
    await waitFor(() => expect(draft!.error).toBe("Price is required"));
    expect(calls.some((c) => c.url.endsWith("/publish"))).toBe(false);
  });
});

function Location() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function renderEntry() {
  return render(
    <MemoryRouter initialEntries={["/admin/content/e1"]}>
      <I18nProvider>
        <Routes>
          <Route path="/admin/content/:id" element={<ContentEditPage />} />
          <Route path="/admin/content/:id/builder" element={<Location />} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("opening an entry", () => {
  it("opens entries on the block canvas", async () => {
    renderEntry();
    expect(await screen.findByTestId("path")).toHaveTextContent("/admin/content/e1/builder");
  });

  it("keeps Custom fields types on the form, with the same settings and Publish button", async () => {
    typeSettings = { editor: "fields" };
    renderEntry();
    expect(await screen.findByRole("button", { name: "More publishing options" })).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("Rye is back");
    expect(screen.queryByTestId("path")).toBeNull();
  });
});
