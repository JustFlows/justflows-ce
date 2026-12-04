// SPDX-License-Identifier: MIT
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "@components/SessionProvider";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import EmailsPage from "../../../../src/pages/admin/settings/EmailsPage";

function jsonResponse(body: unknown): Promise<Response> {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);
}

function template(key: string, label: string) {
  return {
    key, owner: "core", label, description: `${label} email`, purpose: "transactional", recipient: "member",
    disableSafe: false, variables: [],
    current: {
      locale: "en", version: 1, status: "published", enabled: true, senderName: "", replyToPolicy: "global",
      subject: label, preheader: "", html: "<p>Hi</p>", text: "Hi",
    },
  };
}

const PAYLOAD = {
  locale: "en",
  languages: [{ id: "1", code: "en", name: "English", nativeName: "English", isDefault: true, isActive: true, sortOrder: 0 }],
  templates: [template("auth.password-reset", "Password reset"), template("shop.order-confirmation", "Order confirmation")],
  design: {
    version: 1, status: "published",
    design: {
      logoUrl: "", darkLogoUrl: "", accentColor: "#2255ff", pageBackground: "#ffffff", contentBackground: "#ffffff",
      textColor: "#111111", fontFamily: "system-ui", contentWidth: 600, radius: 8, alignment: "left",
      companyName: "", address: "", supportContact: "", footerText: "",
    },
  },
};

function open(search: string) {
  window.history.replaceState(null, "", `/admin/settings/emails${search}`);
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const path = String(input);
    if (path === "/api/auth/me") return jsonResponse({ id: "self", email: "self@example.com", role: "administrator" });
    if (path.startsWith("/api/emails") && path.endsWith("/preview")) return jsonResponse({ subject: "", preheader: "", html: "", text: "", fallback: false, errors: [] });
    if (path.startsWith("/api/emails")) return jsonResponse(PAYLOAD);
    return jsonResponse({});
  }));
  return render(<SessionProvider><I18nProvider><EmailsPage /></I18nProvider></SessionProvider>);
}

describe("Emails deep links", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });

  it("opens the first layout without a query", async () => {
    open("");
    expect(await screen.findByRole("heading", { name: "Password reset" })).toBeInTheDocument();
  });

  it("selects the layout named in ?template=", async () => {
    open("?template=shop.order-confirmation");
    expect(await screen.findByRole("heading", { name: "Order confirmation" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("Order confirmation");
  });

  it("ignores a ?template= that is not a template key", async () => {
    open("?template=..%2Fsecret");
    expect(await screen.findByRole("heading", { name: "Password reset" })).toBeInTheDocument();
  });

  it("opens the shared design with ?panel=design", async () => {
    open("?panel=design");
    expect(await screen.findByRole("tab", { name: "Global design" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Templates" })).toHaveAttribute("aria-selected", "false");
  });
});
