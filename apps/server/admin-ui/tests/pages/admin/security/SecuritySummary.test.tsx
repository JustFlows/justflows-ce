// SPDX-License-Identifier: MIT
import { screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SecuritySummary, securitySummary } from "../../../../src/pages/admin/security/SecuritySummary";
import type { SecurityCheck } from "../../../../src/pages/admin/security/security-checks";
import { expectNoCriticalAxe } from "../../../helpers/a11y";
import { render } from "../../../helpers/render";

const check = (id: string, status: SecurityCheck["status"], severity: SecurityCheck["severity"] = "medium", href: string | null = null): SecurityCheck => ({
  id,
  status,
  severity,
  kind: "configuration",
  scope: "site",
  summary: "",
  checkedAt: "2026-12-02T10:00:00Z",
  href,
  evidence: {},
});

describe("securitySummary", () => {
  it("counts answered checks and picks the most severe one left", () => {
    const summary = securitySummary([
      check("transport.tls", "pass"),
      check("headers.policy", "warn", "low", "/admin/settings/security/headers"),
      check("accounts.mfa", "warn", "high", "/admin/settings/security/sign-in"),
      check("recovery.backup", "unknown"),
    ]);
    expect(summary).toMatchObject({ tone: "warn", passed: 1, answered: 3, left: 2, fixHref: "/admin/settings/security/sign-in" });
    expect(summary.next?.id).toBe("accounts.mfa");
  });

  it("turns red on a failure and never links outside the admin", () => {
    const summary = securitySummary([check("runtime.debug", "fail", "critical", "https://example.com/help")]);
    expect(summary.tone).toBe("error");
    expect(summary.fixHref).toBeNull();
  });
});

describe("SecuritySummary", () => {
  it("says the site is well protected and offers one Fix it", async () => {
    const { container } = render(
      <MemoryRouter>
        <SecuritySummary checks={[check("transport.tls", "pass"), check("accounts.mfa", "warn", "high", "/admin/settings/security/sign-in")]} checkedAt="Checked just now" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Your site is well protected" })).toBeInTheDocument();
    expect(screen.getByText("One thing left: Administrator authenticators.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "1 of 2 checks pass" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fix it: Administrator authenticators" })).toHaveAttribute("href", "/admin/settings/security/sign-in");
    await expectNoCriticalAxe(container);
  });

  it("gives the all-clear without a Fix it", () => {
    render(
      <MemoryRouter>
        <SecuritySummary checks={[check("transport.tls", "pass")]} checkedAt="" />
      </MemoryRouter>,
    );
    expect(screen.getByText("Every check this site can answer passes.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Fix it/ })).toBeNull();
  });

  it("asks for attention when a check fails", () => {
    render(
      <MemoryRouter>
        <SecuritySummary checks={[check("runtime.debug", "fail", "critical", "/admin/settings/diagnostics"), check("accounts.mfa", "warn")]} checkedAt="" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Your site needs attention" })).toBeInTheDocument();
    expect(screen.getByText(/^2 things left\. Start with: /)).toBeInTheDocument();
  });
});
