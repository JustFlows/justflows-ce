import { render, screen, within } from "@testing-library/react";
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

function mockFetch(role: string): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonResponse({ id: "self", email: "self@example.com", role });
      if (path === "/api/languages") return jsonResponse({ languages: LANGUAGES });
      return jsonResponse({});
    }),
  );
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
