import { afterEach, describe, it, expect } from "vitest";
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

describe("getCoreCookies with LiteSpeed Cache", () => {
  const saved = { JF_LITESPEED: process.env.JF_LITESPEED, JF_LSCACHE_ENABLED: process.env.JF_LSCACHE_ENABLED };
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("declares _lscache_vary as necessary while LiteSpeed Cache is on", async () => {
    process.env.JF_LITESPEED = "1";
    process.env.JF_LSCACHE_ENABLED = "1";
    const vary = (await getCoreCookies()).find((c) => c.name === "_lscache_vary");
    expect(vary?.category).toBe("necessary");
    expect(vary?.duration).toBe("1 year");
  });

  it("leaves it out while LiteSpeed Cache is off", async () => {
    process.env.JF_LITESPEED = "1";
    process.env.JF_LSCACHE_ENABLED = "0";
    expect((await getCoreCookies()).map((c) => c.name)).not.toContain("_lscache_vary");
  });
});
