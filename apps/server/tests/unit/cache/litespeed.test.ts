// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearLiteSpeedPurgeQueue,
  contentTypeTag,
  detectLiteSpeed,
  entryTag,
  getLiteSpeedSettings,
  liteSpeedCachePolicy,
  liteSpeedVaryCookie,
  liteSpeedVaryHeader,
  liteSpeedVaryValue,
  LSCACHE_VARY_COOKIE,
  LSCACHE_DEFAULT_TTL,
  LSCACHE_MAX_TTL,
  noteLiteSpeedRequest,
  objectTag,
  pageTags,
  pendingLiteSpeedPurges,
  queueLiteSpeedObjectPurge,
  queueLiteSpeedSitePurge,
  resetLiteSpeedDetection,
  siteTag,
  takeLiteSpeedPurgeHeader,
  type LiteSpeedResponseInput,
} from "../../../src/lib/cache/litespeed.js";

const SITE = "6f1c2a9e-1b2c-4d3e-8f90-0123456789ab";
const OTHER = "0a0b0c0d-0e0f-4a1b-8c2d-3e4f5a6b7c8d";

const ENV_KEYS = ["JF_LITESPEED", "JF_LSCACHE_ENABLED", "JF_LSCACHE_TTL"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  clearLiteSpeedPurgeQueue();
  resetLiteSpeedDetection();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  clearLiteSpeedPurgeQueue();
  resetLiteSpeedDetection();
});

function activate(): void {
  process.env.JF_LITESPEED = "1";
  process.env.JF_LSCACHE_ENABLED = "1";
}

describe("LiteSpeed detection", () => {
  it("is off on a plain Node process", () => {
    expect(detectLiteSpeed({}, "node")).toEqual({ detected: false, source: null });
  });

  it("recognises LiteSpeed's Node runtime by process title or LSNODE_ variables", () => {
    expect(detectLiteSpeed({}, "lsnode:/home/site/app/")).toEqual({ detected: true, source: "lsnode" });
    expect(detectLiteSpeed({ LSNODE_ROOT: "/home/site/app" }, "node")).toEqual({ detected: true, source: "lsnode" });
  });

  it("recognises the X-LSCACHE request header LiteSpeed adds", () => {
    noteLiteSpeedRequest({ "x-lscache": "on" });
    expect(detectLiteSpeed({}, "node")).toEqual({ detected: true, source: "request" });
  });

  it("ignores an empty X-LSCACHE header", () => {
    noteLiteSpeedRequest({ "x-lscache": "" });
    expect(detectLiteSpeed({}, "node").detected).toBe(false);
  });

  it("lets JF_LITESPEED declare or hide LiteSpeed", () => {
    expect(detectLiteSpeed({ JF_LITESPEED: "1" }, "node")).toEqual({ detected: true, source: "env" });
    expect(detectLiteSpeed({ JF_LITESPEED: "0" }, "lsnode:/app")).toEqual({ detected: false, source: null });
  });
});

describe("LiteSpeed settings", () => {
  it("is off by default with the default lifetime", () => {
    expect(getLiteSpeedSettings({})).toEqual({ enabled: false, ttlSeconds: LSCACHE_DEFAULT_TTL });
  });

  it("reads the switch and clamps the lifetime", () => {
    expect(getLiteSpeedSettings({ JF_LSCACHE_ENABLED: "1", JF_LSCACHE_TTL: "120" })).toEqual({ enabled: true, ttlSeconds: 120 });
    expect(getLiteSpeedSettings({ JF_LSCACHE_TTL: "0" }).ttlSeconds).toBe(LSCACHE_DEFAULT_TTL);
    expect(getLiteSpeedSettings({ JF_LSCACHE_TTL: "99999999" }).ttlSeconds).toBe(LSCACHE_MAX_TTL);
  });
});

describe("LiteSpeed tags", () => {
  it("starts every tag with the site, so sites sharing a vhost stay apart", () => {
    expect(siteTag(SITE)).toBe("jf_6f1c2a9e1b2c4d3e8f900123456789ab");
    expect(siteTag(undefined)).toBe("jf_site");
    expect(objectTag(SITE, "menus")).not.toBe(objectTag(OTHER, "menus"));
  });

  it("names object tags after the object cache key prefixes", () => {
    const prefix = siteTag(SITE);
    expect(objectTag(SITE, "pages")).toBe(`${prefix}_page_html`);
    expect(objectTag(SITE, "content")).toBe(`${prefix}_content`);
    expect(objectTag(SITE, "menus")).toBe(`${prefix}_menus`);
    expect(objectTag(SITE, "theme")).toBe(`${prefix}_theme_mods`);
    expect(objectTag(SITE, "cssProviders")).toBe(`${prefix}_css_provider`);
    expect(objectTag(SITE, "site")).toBe(`${prefix}_site_ctx`);
  });

  it("tags a page with its site, every object layer, its type and its entry", () => {
    const tags = pageTags(SITE, { id: "42", type: "post" });
    expect(tags).toContain(siteTag(SITE));
    for (const object of ["pages", "content", "menus", "theme", "cssProviders", "site"] as const) {
      expect(tags).toContain(objectTag(SITE, object));
    }
    expect(tags).toContain(contentTypeTag(SITE, "post"));
    expect(tags).toContain(entryTag(SITE, "42"));
    expect(tags.every((tag) => /^[a-z0-9_]+$/.test(tag))).toBe(true);
  });
});

describe("LiteSpeed purge queue", () => {
  it("queues nothing while LSCache is off", () => {
    process.env.JF_LITESPEED = "1";
    process.env.JF_LSCACHE_ENABLED = "0";
    queueLiteSpeedObjectPurge(SITE, ["menus", "pages"]);
    expect(takeLiteSpeedPurgeHeader(SITE)).toBeNull();
  });

  it("queues nothing when LiteSpeed is not in front", () => {
    process.env.JF_LITESPEED = "0";
    process.env.JF_LSCACHE_ENABLED = "1";
    queueLiteSpeedSitePurge(SITE);
    expect(takeLiteSpeedPurgeHeader(SITE)).toBeNull();
  });

  it("sends the object tags of a change once, on the site's next response", () => {
    activate();
    queueLiteSpeedObjectPurge(SITE, ["menus", "pages"]);
    queueLiteSpeedObjectPurge(SITE, ["menus"]);
    expect(takeLiteSpeedPurgeHeader(OTHER)).toBeNull();
    expect(takeLiteSpeedPurgeHeader(SITE)).toBe(`tag=${objectTag(SITE, "menus")}, tag=${objectTag(SITE, "pages")}`);
    expect(takeLiteSpeedPurgeHeader(SITE)).toBeNull();
  });

  it("purges a whole site by its site tag", () => {
    activate();
    queueLiteSpeedSitePurge(SITE);
    expect(takeLiteSpeedPurgeHeader(SITE)).toBe(`tag=${siteTag(SITE)}`);
  });

  it("purges everything with * on any site's next response", () => {
    activate();
    queueLiteSpeedObjectPurge(SITE, ["menus"]);
    queueLiteSpeedSitePurge(undefined, { all: true });
    expect(pendingLiteSpeedPurges(OTHER)).toEqual(["*"]);
    expect(takeLiteSpeedPurgeHeader(OTHER)).toBe("*");
    expect(takeLiteSpeedPurgeHeader(OTHER)).toBeNull();
  });

  it("keeps per-site queues apart", () => {
    activate();
    queueLiteSpeedObjectPurge(SITE, ["menus"]);
    queueLiteSpeedObjectPurge(OTHER, ["theme"]);
    expect(pendingLiteSpeedPurges(SITE)).toEqual([objectTag(SITE, "menus")]);
    expect(takeLiteSpeedPurgeHeader(OTHER)).toBe(`tag=${objectTag(OTHER, "theme")}`);
    expect(pendingLiteSpeedPurges(SITE)).toEqual([objectTag(SITE, "menus")]);
  });
});

describe("LiteSpeed response policy", () => {
  function input(overrides: Partial<LiteSpeedResponseInput> = {}): LiteSpeedResponseInput {
    return {
      method: "GET",
      path: "/about",
      query: {},
      cookieHeader: undefined,
      authorization: undefined,
      statusCode: 200,
      contentType: "text/html; charset=utf-8",
      cacheControl: "no-cache",
      setCookie: false,
      ttlSeconds: 600,
      ...overrides,
    };
  }

  it("keeps an anonymous public page for the configured lifetime", () => {
    expect(liteSpeedCachePolicy(input())).toEqual({ cacheControl: "public, max-age=600", cacheable: true });
  });

  it("keeps a content type's shorter lifetime", () => {
    expect(liteSpeedCachePolicy(input({ contentTtl: 60 })).cacheControl).toBe("public, max-age=60");
    expect(liteSpeedCachePolicy(input({ contentTtl: 9000 })).cacheControl).toBe("public, max-age=600");
  });

  it.each([
    ["/admin", {}],
    ["/admin/content", {}],
    ["/api/content", {}],
    ["/ext/shop/cart", {}],
    ["/login", {}],
    ["/account/orders", {}],
    ["/uploads/a.png", {}],
  ])("never caches %s", (path, extra) => {
    expect(liteSpeedCachePolicy(input({ path, ...extra }))).toEqual({ cacheControl: "no-cache", cacheable: false });
  });

  it.each<[string, Partial<LiteSpeedResponseInput>]>([
    ["a signed-in editor", { cookieHeader: "jf_locale=en; jf_session=abc" }],
    ["an API key", { authorization: "Bearer x" }],
    ["a preview", { query: { preview: "1" } }],
    ["a private page", { cacheControl: "private, no-store" }],
    ["a response that sets a cookie", { setCookie: true }],
    ["a 404", { statusCode: 404 }],
    ["a redirect", { statusCode: 302 }],
    ["a POST", { method: "POST" }],
    ["JSON", { contentType: "application/json" }],
  ])("sends no-cache for %s", (_label, overrides) => {
    expect(liteSpeedCachePolicy(input(overrides)).cacheable).toBe(false);
  });

  it("does not mistake another cookie for the session", () => {
    expect(liteSpeedCachePolicy(input({ cookieHeader: "not_jf_session=1; jf_locale=nl" })).cacheable).toBe(true);
  });

  it("varies on the session and locale cookies", () => {
    expect(liteSpeedVaryHeader()).toBe("cookie=jf_session, cookie=jf_locale");
  });
});

describe("_lscache_vary", () => {
  it("names the visitor's state without the session token", () => {
    expect(liteSpeedVaryValue({})).toBe("");
    expect(liteSpeedVaryValue({ session: "eyJ.secret.token" })).toBe("session");
    expect(liteSpeedVaryValue({ locale: "nl" })).toBe("locale-nl");
    expect(liteSpeedVaryValue({ session: "x", locale: "pt-BR" })).toBe("session.locale-pt-BR");
    expect(liteSpeedVaryValue({ locale: "nl; Path=/<script>" })).toBe("locale-nlPathscript");
  });

  it("sets the cookie for a request that carries a session but no vary cookie", () => {
    const line = liteSpeedVaryCookie({ cookieHeader: "jf_session=abc; jf_csrf=x", setCookie: undefined, secure: true });
    expect(line).toBe(`${LSCACHE_VARY_COOKIE}=session; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure`);
    expect(line).not.toContain("abc");
  });

  it("leaves a matching cookie alone and sends nothing to an anonymous visitor", () => {
    expect(liteSpeedVaryCookie({ cookieHeader: "jf_session=abc; _lscache_vary=session", setCookie: undefined, secure: false })).toBeNull();
    expect(liteSpeedVaryCookie({ cookieHeader: undefined, setCookie: undefined, secure: false })).toBeNull();
    expect(liteSpeedVaryCookie({ cookieHeader: "jf_consent=1", setCookie: undefined, secure: false })).toBeNull();
  });

  it("follows a sign-in, a sign-out and a language switch in the same response", () => {
    expect(
      liteSpeedVaryCookie({ cookieHeader: undefined, setCookie: ["jf_session=new; Path=/; HttpOnly", "jf_csrf=t; Path=/"], secure: false }),
    ).toMatch(/^_lscache_vary=session; Max-Age=31536000;/);
    expect(
      liteSpeedVaryCookie({
        cookieHeader: "jf_session=old; _lscache_vary=session",
        setCookie: "jf_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
        secure: false,
      }),
    ).toBe("_lscache_vary=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax");
    expect(
      liteSpeedVaryCookie({ cookieHeader: "_lscache_vary=locale-en", setCookie: "jf_locale=de; Max-Age=31536000; Path=/", secure: false }),
    ).toMatch(/^_lscache_vary=locale-de;/);
    expect(
      liteSpeedVaryCookie({ cookieHeader: "jf_locale=de; _lscache_vary=locale-de", setCookie: "jf_locale=x; Max-Age=0", secure: false }),
    ).toMatch(/^_lscache_vary=; Max-Age=0;/);
  });

  it("clears a stale vary cookie once the session is gone", () => {
    expect(liteSpeedVaryCookie({ cookieHeader: "_lscache_vary=session", setCookie: undefined, secure: false })).toMatch(
      /^_lscache_vary=; Max-Age=0;/,
    );
  });
});

describe("liteSpeedCachePolicy noStore", () => {
  it("keeps an outdated but shareable response out of LiteSpeed", () => {
    const base: LiteSpeedResponseInput = {
      method: "GET",
      path: "/about",
      query: {},
      cookieHeader: undefined,
      authorization: undefined,
      statusCode: 200,
      contentType: "text/html; charset=utf-8",
      cacheControl: "public, max-age=60, stale-while-revalidate=300",
      setCookie: false,
      ttlSeconds: 600,
    };
    expect(liteSpeedCachePolicy(base)).toEqual({ cacheControl: "public, max-age=600", cacheable: true });
    expect(liteSpeedCachePolicy({ ...base, noStore: true })).toEqual({ cacheControl: "no-cache", cacheable: false });
  });
});
