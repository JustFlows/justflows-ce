import { describe, it, expect } from "vitest";
import { CORE_COOKIES, getCoreCookies } from "../../../src/lib/security/cookie-registry.js";

describe("CORE_COOKIES", () => {
  it("covers session, CSRF, locale, and the admin theme", () => {
    expect(CORE_COOKIES.map((c) => c.name).sort()).toEqual(["jf_admin_nav", "jf_admin_settings_nav", "jf_admin_theme", "jf_csrf", "jf_locale", "jf_session"]);
    expect(CORE_COOKIES.find((c) => c.name === "jf_session")?.category).toBe("necessary");
    expect(CORE_COOKIES.find((c) => c.name === "jf_locale")?.category).toBe("preferences");
    expect(CORE_COOKIES.find((c) => c.name === "jf_admin_theme")?.category).toBe("preferences");
  });
});

describe("getCoreCookies", () => {
  it("lists only the host's own cookies; plugins declare what their markup causes", async () => {
    expect((await getCoreCookies()).map((c) => c.name).sort()).toEqual(["jf_admin_nav", "jf_admin_settings_nav", "jf_admin_theme", "jf_csrf", "jf_locale", "jf_session"]);
  });
});
