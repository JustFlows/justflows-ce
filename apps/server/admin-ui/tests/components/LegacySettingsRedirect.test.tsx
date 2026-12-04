// SPDX-License-Identifier: MIT
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { LEGACY_SETTINGS_PATHS } from "../../../src/lib/admin/settings-paths";
import { LegacySettingsRedirect } from "../../src/components/LegacySettingsRedirect";
import { settingsGroupOf } from "../../src/config/settings-registry";
import { ADMIN_NAV_DOMAINS } from "../../src/config/admin-nav";

function At() {
  const location = useLocation();
  return <output data-testid="at">{location.pathname + location.search + location.hash}</output>;
}

function open(url: string) {
  const { unmount } = render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        {LEGACY_SETTINGS_PATHS.map(([from]) => (
          <Route key={from} path={`${from}/*`} element={<LegacySettingsRedirect />} />
        ))}
        <Route path="*" element={<At />} />
      </Routes>
    </MemoryRouter>,
  );
  const at = screen.getByTestId("at").textContent;
  unmount();
  return at;
}

describe("LegacySettingsRedirect", () => {
  it("opens a Settings page's old address under /admin/settings, keeping query and hash", () => {
    expect(open("/admin/languages")).toBe("/admin/settings/languages");
    expect(open("/admin/emails?template=core.welcome")).toBe("/admin/settings/emails?template=core.welcome");
    expect(open("/admin/security/headers#hsts")).toBe("/admin/settings/security/headers#hsts");
    expect(open("/admin/users/me?enrol=passkey")).toBe("/admin/settings/account?enrol=passkey");
    expect(open("/admin/health?requestId=r1")).toBe("/admin/settings/diagnostics?requestId=r1");
  });

  it("points every old address at a page in the Settings menu", () => {
    const settingsPages = ADMIN_NAV_DOMAINS.filter((domain) => domain.group === "settings").flatMap((domain) =>
      domain.items.map((item) => ({ item, domain })),
    );
    for (const [, to] of LEGACY_SETTINGS_PATHS) {
      const page = settingsPages.find(({ item }) => item.to === to);
      expect(page, to).toBeDefined();
      expect(settingsGroupOf(page!.item, page!.domain), to).toBeTruthy();
    }
  });

  it("files every Settings menu page under /admin/settings", () => {
    const paths = ADMIN_NAV_DOMAINS.filter((domain) => domain.group === "settings").flatMap((domain) => domain.items.map((item) => item.to));
    for (const path of paths) expect(path === "/admin/settings" || path.startsWith("/admin/settings/"), path).toBe(true);
  });
});
