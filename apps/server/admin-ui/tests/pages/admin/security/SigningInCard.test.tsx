// SPDX-License-Identifier: MIT
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SigningInCard, staffTwoStep, withStaffTwoStep } from "../../../../src/pages/admin/security/SigningInCard";
import { expectNoCriticalAxe } from "../../../helpers/a11y";
import { render } from "../../../helpers/render";

/** An administrator: every security page is open. */
vi.mock("../../../../src/components/useNavAccess", () => ({ useNavAccess: () => ({ role: "administrator", canOpen: () => true }) }));

const roles = [
  { id: "administrator", name: "Administrator" },
  { id: "editor", name: "Editor" },
  { id: "author", name: "Author" },
  { id: "member", name: "Member" },
];

function mockServer(requiredRoles: string[], adminPath = "/admin", signInStatus = 200) {
  const puts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/security/sign-in" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { mfa: { requiredRoles: string[] } };
        puts.push(body);
        return new Response(JSON.stringify({ mfa: body.mfa, providers: [] }), { status: 200 });
      }
      if (url === "/api/security/sign-in") return new Response(JSON.stringify({ mfa: { requiredRoles }, roles, providers: [] }), { status: signInStatus });
      if (url === "/api/security/admin-path") return new Response(JSON.stringify({ config: { path: adminPath } }), { status: 200 });
      return new Response("{}", { status: 404 });
    }),
  );
  return puts;
}

function renderCard() {
  return render(
    <MemoryRouter>
      <SigningInCard />
    </MemoryRouter>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("staff two-step rules", () => {
  const site = roles.map((role) => role.id);
  it("reads all, some or none of the staff roles", () => {
    expect(staffTwoStep(["administrator", "editor", "author"], site)).toBe("all");
    expect(staffTwoStep(["administrator"], site)).toBe("some");
    expect(staffTwoStep(["member"], site)).toBe("none");
  });
  it("adds or removes only the staff roles", () => {
    expect(withStaffTwoStep(["member"], site, true).sort()).toEqual(["administrator", "author", "editor", "member"]);
    expect(withStaffTwoStep(["administrator", "member"], site, false)).toEqual(["member"]);
  });
});

describe("SigningInCard", () => {
  it("says in plain words what protects sign-in, with Advanced folded away", async () => {
    mockServer([], "/backstage");
    const { container } = renderCard();
    expect(await screen.findByRole("switch", { name: /Two-step sign in for staff/ })).not.toBeChecked();
    expect(screen.getByText("/backstage")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", "/admin/settings/security/admin-path");
    expect(screen.getByText("Always on")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Advanced/ })).toHaveAttribute("aria-expanded", "false");
    await expectNoCriticalAxe(container);
  });

  it("asks before requiring two-step for all staff, then saves only that policy", async () => {
    const puts = mockServer(["member"]);
    renderCard();
    fireEvent.click(await screen.findByRole("switch", { name: /Two-step sign in for staff/ }));
    expect(screen.getByRole("dialog", { name: "Check your own account first" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: /Two-step sign in for staff/ })).toBeChecked());
    expect(puts).toHaveLength(1);
    const sent = puts[0] as { mfa: { requiredRoles: string[] }; providers?: unknown };
    expect(sent.mfa.requiredRoles.sort()).toEqual(["administrator", "author", "editor", "member"]);
    expect(sent).not.toHaveProperty("providers");
  });

  it("names the roles when only some staff must use it, and offers set-up for the default admin address", async () => {
    mockServer(["administrator"]);
    renderCard();
    expect(await screen.findByText(/Required now for Administrator/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Set up" })).toBeInTheDocument();
  });

  it("shows nothing to people who may not change sign-in", async () => {
    mockServer([], "/admin", 403);
    const { container } = renderCard();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
