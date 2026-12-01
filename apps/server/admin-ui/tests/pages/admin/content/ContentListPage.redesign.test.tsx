// SPDX-License-Identifier: MIT
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import ContentListPage from "../../../../src/pages/admin/content/ContentListPage";

const rows = [
  { id: "a", title: "Rye is back", slug: "rye", type: "post", locale: "en-US", status: "published", updatedAt: new Date().toISOString() },
  { id: "b", title: "Holiday breads", slug: "holiday", type: "post", locale: "en-US", status: "draft", updatedAt: new Date().toISOString() },
  { id: "c", title: "Sourdough recipe", slug: "sourdough", type: "recipe", locale: "en-US", status: "draft", updatedAt: new Date().toISOString() },
];

function json(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);
}

function mockFetch(refuse: string[] = []) {
  const calls: Array<{ method: string; url: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url });
      if (url.startsWith("/api/content?")) return json({ items: rows, nextCursor: null });
      if (url === "/api/content-types") return json({ types: [{ slug: "post", label: "Post" }, { slug: "recipe", label: "Recipe", settings: { pluralLabel: "Recipes" } }] });
      if (url === "/api/languages") return json({ languages: [{ code: "en-US", isDefault: true }] });
      if (url === "/api/settings") return json({});
      if (url.startsWith("/api/content/") && method !== "GET") {
        const id = url.split("/")[3]!;
        return refuse.includes(id) ? json({ error: "Forbidden" }, 403) : json({});
      }
      return json({});
    }),
  );
  return calls;
}

function Location() {
  const location = useLocation();
  return <output data-testid="search">{location.search}</output>;
}

function renderList(path = "/admin/content") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <I18nProvider>
        <ContentListPage />
        <Location />
      </I18nProvider>
    </MemoryRouter>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("one content list for every type", () => {
  it("narrows to one type, named in its plural, without repeating the menu", async () => {
    mockFetch();
    renderList("/admin/content?type=recipe");
    expect(await screen.findByRole("link", { name: "Sourdough recipe" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Rye is back" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Recipes");
    /** The sidebar lists the types; the page has no second list of them. */
    expect(screen.queryByRole("navigation", { name: "Collections" })).toBeNull();
    expect(screen.getByRole("link", { name: "Trash" })).toHaveAttribute("href", "/admin/trash");
  });

  it("filters by status tab and keeps the filter in the address bar", async () => {
    mockFetch();
    renderList();
    await screen.findByRole("link", { name: "Rye is back" });
    expect(screen.getByRole("tab", { name: /Draft.*2/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Draft/ }));
    expect(screen.getByTestId("search")).toHaveTextContent("status=draft");
    expect(screen.queryByRole("link", { name: "Rye is back" })).toBeNull();
    expect(screen.getByRole("link", { name: "Holiday breads" })).toBeInTheDocument();
  });

  it("publishes selected entries one by one and reports the ones that failed", async () => {
    const calls = mockFetch(["c"]);
    renderList();
    await screen.findByRole("link", { name: "Holiday breads" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Holiday breads" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Sourdough recipe" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(screen.getByText(/1 could not be changed/)).toBeInTheDocument());
    expect(screen.getByText(/Sourdough recipe \(Forbidden\)/)).toBeInTheDocument();
    expect(calls.filter((call) => call.method === "POST").map((call) => call.url).sort()).toEqual([
      "/api/content/b/publish",
      "/api/content/c/publish",
    ]);
  });

  it("only unpublishes entries that are published", async () => {
    const calls = mockFetch();
    renderList();
    await screen.findByRole("link", { name: "Rye is back" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Holiday breads" }));
    expect(screen.getByRole("button", { name: "Unpublish" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Rye is back" }));
    fireEvent.click(screen.getByRole("button", { name: "Unpublish" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.url)).toEqual(["/api/content/a"]);
  });
});
