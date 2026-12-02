import { render } from "../../../helpers/render";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "@components/SessionProvider";
import UsersPage from "../../../../src/pages/admin/users/UsersPage";

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

const USERS = [
  { id: "admin-1", email: "admin@example.com", username: "admin", display_name: "Admin One", role: "administrator", created_at: "2026-01-01T00:00:00.000Z" },
  { id: "member-1", email: "member@example.com", username: "member", display_name: "Member One", role: "subscriber", created_at: "2026-01-02T00:00:00.000Z" },
];

function mockFetch(role: string, onDelete?: (id: string) => void): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/auth/me") return jsonResponse({ id: "self", email: "self@example.com", role });
      if (path === "/api/users" && (!init || init.method === undefined)) {
        return jsonResponse({ users: USERS });
      }
      if (init?.method === "DELETE") {
        const id = path.split("/").pop()!;
        onDelete?.(id);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({});
    }),
  );
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/users"]}>
      <SessionProvider>
        <Routes>
          <Route path="/admin/users" element={<UsersPage />} />
          <Route path="/admin/users/:id" element={<div>User detail</div>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("UsersPage as an administrator", () => {
  beforeEach(() => mockFetch("administrator"));
  afterEach(() => vi.unstubAllGlobals());

  it("labels each cell for the phone card layout", async () => {
    mockFetch("administrator");
    renderPage();
    const row = (await screen.findByText("Member One")).closest("tr")!;
    expect(row.closest("table")).toHaveClass("jf-table--cards");
    expect(within(row).getByText("member@example.com").closest("td")).toHaveAttribute("data-label", "Email");
    expect(within(row).getByText("@member").closest("td")).toHaveAttribute("data-label", "Username");
    expect(within(row).getByText("2026-01-02").closest("td")).toHaveAttribute("data-label", "Joined");
  });

  it("shows Edit for every user and Remove only for non-administrators", async () => {
    renderPage();

    const adminRow = (await screen.findByText("Admin One")).closest("tr")!;
    expect(within(adminRow).getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/admin/users/admin-1");
    expect(within(adminRow).queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    const memberRow = screen.getByText("Member One").closest("tr")!;
    expect(within(memberRow).getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/admin/users/member-1");
    expect(within(memberRow).getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("does nothing when the removal is not confirmed", async () => {
    const onDelete = vi.fn();
    mockFetch("administrator", onDelete);
    vi.stubGlobal("confirm", vi.fn(() => false));
    const user = userEvent.setup();

    renderPage();

    const memberRow = (await screen.findByText("Member One")).closest("tr")!;
    await user.click(within(memberRow).getByRole("button", { name: "Remove" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Member One")).toBeInTheDocument();
  });

  it("removes the row and shows a notice once confirmed", async () => {
    const onDelete = vi.fn();
    mockFetch("administrator", onDelete);
    vi.stubGlobal("confirm", vi.fn(() => true));
    const user = userEvent.setup();

    renderPage();

    const memberRow = (await screen.findByText("Member One")).closest("tr")!;
    await user.click(within(memberRow).getByRole("button", { name: "Remove" }));

    expect(onDelete).toHaveBeenCalledWith("member-1");
    await waitFor(() => expect(screen.queryByText("Member One")).not.toBeInTheDocument());
    expect(screen.getByText("User removed.")).toBeInTheDocument();
  });
});

describe("UsersPage as an editor", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the roster read-only, with no invite, edit, or remove controls", async () => {
    mockFetch("editor");
    renderPage();

    await screen.findByText("Member One");
    expect(screen.queryByRole("button", { name: "+ Invite user" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("links each user's name to their detail page", async () => {
    mockFetch("editor");
    renderPage();

    expect(await screen.findByRole("link", { name: "Member One" })).toHaveAttribute("href", "/admin/users/member-1");
  });

  it("opens the user when the row is clicked", async () => {
    mockFetch("editor");
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByText("member@example.com"));
    expect(await screen.findByText("User detail")).toBeInTheDocument();
  });
});
