import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "@components/SessionProvider";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import LanguagesPage from "../../../../src/pages/admin/settings/LanguagesPage";

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

const LANGUAGES = [
  {
    id: "lang-en",
    code: "en-US",
    name: "English",
    nativeName: "English",
    isDefault: true,
    isActive: true,
    sortOrder: 0,
  },
  {
    id: "lang-nl",
    code: "nl-NL",
    name: "Dutch (Netherlands)",
    nativeName: "Nederlands (Nederland)",
    isDefault: false,
    isActive: true,
    sortOrder: 1,
  },
];

const MOVE_RESULT = {
  from: "en-US",
  to: "nl-NL",
  moved: { content: 4, revisions: 2, emailTemplates: 0, headerOverrides: 0, widgetOverrides: 0, menus: 1, accessScopes: 0, contentTypeNames: 1 },
  conflicts: [{ kind: "content", id: "c1", label: "page: Pricing", reason: "slug" }],
  conflictCount: 1,
  sourceRemoved: false,
};

function mockFetch(role: string) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path === "/api/auth/me") return jsonResponse({ id: "self", email: "self@example.com", role });
    if (path === "/api/languages") return jsonResponse({ languages: LANGUAGES });
    if (path === "/api/languages/move") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { dryRun?: boolean };
      return jsonResponse({ ...MOVE_RESULT, dryRun: body.dryRun === true });
    }
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function moveBodies(fetchMock: ReturnType<typeof mockFetch>) {
  return fetchMock.mock.calls
    .filter(([input]) => String(input) === "/api/languages/move")
    .map(([, init]) => JSON.parse(String(init?.body)));
}

function renderPage() {
  return render(
    <SessionProvider>
      <I18nProvider>
        <LanguagesPage />
      </I18nProvider>
    </SessionProvider>,
  );
}

describe("LanguagesPage as an administrator", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("labels each cell for the phone card layout", async () => {
    mockFetch("administrator");
    renderPage();
    const row = (await screen.findByText("nl-NL")).closest("tr")!;
    expect(row.closest("table")).toHaveClass("jf-table--cards");
    expect(within(row).getByText("nl-NL").closest("td")).toHaveAttribute("data-label", "Code");
    expect(within(row).getByText("Nederlands (Nederland)").closest("td")).toHaveAttribute("data-label", "Native name");
  });

  it("shows delete for a non-default language only", async () => {
    mockFetch("administrator");
    renderPage();

    expect(await screen.findByText("nl-NL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
  });
});

describe("LanguagesPage moving content between languages", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("checks first, shows counts and conflicts, then moves after confirming", async () => {
    const fetchMock = mockFetch("administrator");
    renderPage();

    const move = await screen.findByRole("button", { name: "Move content" });
    expect(move).toBeDisabled();
    expect(screen.getByLabelText("From")).toHaveValue("en-US");
    expect(screen.getByLabelText("To")).toHaveValue("nl-NL");

    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText("Entries: 4")).toBeInTheDocument();
    expect(screen.getByText("Menus with language rules: 1")).toBeInTheDocument();
    expect(screen.getByText("Stays in en-US: 1")).toBeInTheDocument();
    expect(screen.getByText("page: Pricing (same address)")).toBeInTheDocument();
    expect(moveBodies(fetchMock)).toEqual([{ from: "en-US", to: "nl-NL", dryRun: true, removeSource: true }]);

    fireEvent.click(screen.getByRole("button", { name: "Move content" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Move content" }));

    expect(await screen.findByText("Moved from en-US to nl-NL")).toBeInTheDocument();
    expect(screen.getByText("en-US was kept because some items stayed behind.")).toBeInTheDocument();
    expect(moveBodies(fetchMock)[1]).toEqual({ from: "en-US", to: "nl-NL", dryRun: false, removeSource: true });
  });

  it("never offers the source language as the target", async () => {
    mockFetch("administrator");
    renderPage();

    const to = await screen.findByLabelText("To");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "nl-NL" } });
    await waitFor(() => expect(to).toHaveValue("en-US"));
    expect(within(to).queryByRole("option", { name: /nl-NL/ })).not.toBeInTheDocument();
  });

  it("is hidden from editors", async () => {
    mockFetch("editor");
    renderPage();

    expect(await screen.findByText("nl-NL")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check" })).not.toBeInTheDocument();
  });
});

describe("LanguagesPage as an editor", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows languages read-only, with no delete control", async () => {
    mockFetch("editor");
    renderPage();

    expect(await screen.findByText("nl-NL")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument();
  });
});
