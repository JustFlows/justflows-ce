// SPDX-License-Identifier: MIT
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const SITE = "6f1c2a9e-1b2c-4d3e-8f90-0123456789ab";
vi.mock("../../../src/lib/tenancy/context.js", () => ({ getTenantContext: () => ({ siteId: SITE }) }));

import { liteSpeedCacheMiddleware } from "../../../src/middleware/litespeed-cache.js";
import { createGzipMiddleware } from "../../../src/middleware/gzip.js";
import {
  clearLiteSpeedPurgeQueue,
  entryTag,
  objectTag,
  queueLiteSpeedObjectPurge,
  resetLiteSpeedDetection,
  siteTag,
} from "../../../src/lib/cache/litespeed.js";

describe("LiteSpeed cache middleware", () => {
  let server: Server;
  let base = "";

  beforeAll(async () => {
    const app = express();
    app.use(createGzipMiddleware());
    app.use(liteSpeedCacheMiddleware);
    app.get("/about", (_req, res) => {
      res.locals.jfLiteSpeedEntry = { id: "42", type: "page" };
      res.setHeader("Cache-Control", "no-cache");
      res.type("html").send(`<p>${"about ".repeat(400)}</p>`);
    });
    app.get("/stale-export", (_req, res) => {
      res.locals.jfLiteSpeedNoStore = true;
      res.setHeader("Cache-Control", "public, max-age=60");
      res.type("html").send("<p>old copy</p>");
    });
    app.get("/members", (_req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      res.type("html").send("<p>private</p>");
    });
    app.get("/api/content", (_req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ ok: true });
    });
    app.post("/login", (_req, res) => {
      res.cookie("jf_session", "signed-token", { httpOnly: true, path: "/" });
      res.redirect(303, "/about");
    });
    app.post("/logout", (_req, res) => {
      res.clearCookie("jf_session", { httpOnly: true, path: "/" });
      res.redirect(303, "/about");
    });
    app.post("/api/menus", (_req, res) => {
      queueLiteSpeedObjectPurge(SITE, ["menus", "pages"]);
      res.json({ saved: true });
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    saved.JF_LITESPEED = process.env.JF_LITESPEED;
    saved.JF_LSCACHE_ENABLED = process.env.JF_LSCACHE_ENABLED;
    saved.JF_LSCACHE_TTL = process.env.JF_LSCACHE_TTL;
    saved.JF_GZIP_ENABLED = process.env.JF_GZIP_ENABLED;
    /** Compression wraps writeHead too; both must apply. */
    process.env.JF_GZIP_ENABLED = "1";
    process.env.JF_LITESPEED = "1";
    process.env.JF_LSCACHE_ENABLED = "1";
    process.env.JF_LSCACHE_TTL = "900";
    clearLiteSpeedPurgeQueue();
    resetLiteSpeedDetection();
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    clearLiteSpeedPurgeQueue();
  });

  it("marks an anonymous page public, tags it, and varies on the session cookie", async () => {
    const res = await fetch(`${base}/about`, { headers: { "Accept-Encoding": "gzip" } });
    expect(res.headers.get("x-litespeed-cache-control")).toBe("public, max-age=900");
    const tags = res.headers.get("x-litespeed-tag")?.split(",") ?? [];
    expect(tags).toContain(siteTag(SITE));
    expect(tags).toContain(objectTag(SITE, "menus"));
    expect(tags).toContain(entryTag(SITE, "42"));
    expect(res.headers.get("x-litespeed-vary")).toBe("cookie=jf_session, cookie=jf_locale");
    /** The browser header is left alone; LiteSpeed ignores it once its own header is present. */
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(await res.text()).toContain("about");
  });

  it("sends no-cache to a signed-in editor", async () => {
    const res = await fetch(`${base}/about`, { headers: { Cookie: "jf_session=abc" } });
    expect(res.headers.get("x-litespeed-cache-control")).toBe("no-cache");
    expect(res.headers.get("x-litespeed-tag")).toBeNull();
  });

  it("sends no-cache for private pages and the API, next to the app's own no-store", async () => {
    for (const path of ["/members", "/api/content"]) {
      const res = await fetch(`${base}${path}`);
      expect(res.headers.get("x-litespeed-cache-control")).toBe("no-cache");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("puts a save's purge on the save's own response", async () => {
    const res = await fetch(`${base}/api/menus`, { method: "POST" });
    expect(res.headers.get("x-litespeed-purge")).toBe(
      `tag=${objectTag(SITE, "menus")}, tag=${objectTag(SITE, "pages")}`,
    );
    const next = await fetch(`${base}/about`);
    expect(next.headers.get("x-litespeed-purge")).toBeNull();
  });

  it("sends a purge queued in the background on the next response", async () => {
    queueLiteSpeedObjectPurge(SITE, ["theme"]);
    const res = await fetch(`${base}/about`);
    expect(res.headers.get("x-litespeed-purge")).toBe(`tag=${objectTag(SITE, "theme")}`);
  });

  /**
   * OpenLiteSpeed keys its cache on `_lscache_vary` and ignores X-LiteSpeed-Vary
   * at lookup, so without this cookie a signed-in visitor got the anonymous page.
   */
  it("moves a signed-in visitor to their own cache key and does not cache that response", async () => {
    const res = await fetch(`${base}/about`, { headers: { Cookie: "jf_session=signed-token" } });
    expect(res.headers.get("x-litespeed-cache-control")).toBe("no-cache");
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^_lscache_vary=session; Max-Age=31536000; Path=\/; HttpOnly; SameSite=Lax$/);
    expect(cookies[0]).not.toContain("signed-token");
  });

  it("sets the vary cookie on sign-in and clears it on sign-out", async () => {
    const signIn = await fetch(`${base}/login`, { method: "POST", redirect: "manual" });
    expect(signIn.headers.getSetCookie().some((c) => c.startsWith("_lscache_vary=session;"))).toBe(true);
    const signOut = await fetch(`${base}/logout`, {
      method: "POST",
      redirect: "manual",
      headers: { Cookie: "jf_session=signed-token; _lscache_vary=session" },
    });
    expect(signOut.headers.getSetCookie().some((c) => c.startsWith("_lscache_vary=; Max-Age=0;"))).toBe(true);
  });

  it("sends no vary cookie to an anonymous visitor and keeps the page cacheable", async () => {
    const res = await fetch(`${base}/about`, { headers: { Cookie: "jf_consent=1" } });
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(res.headers.get("x-litespeed-cache-control")).toBe("public, max-age=900");
  });

  it("does not cache the page that clears a stale vary cookie", async () => {
    const res = await fetch(`${base}/about`, { headers: { Cookie: "_lscache_vary=session" } });
    expect(res.headers.getSetCookie()[0]).toMatch(/^_lscache_vary=; Max-Age=0;/);
    expect(res.headers.get("x-litespeed-cache-control")).toBe("no-cache");
  });

  it("does not let LiteSpeed keep a page the static export served stale", async () => {
    const res = await fetch(`${base}/stale-export`);
    expect(res.headers.get("x-litespeed-cache-control")).toBe("no-cache");
    expect(res.headers.get("x-litespeed-tag")).toBeNull();
  });

  it("sends no LiteSpeed headers at all while LSCache is off", async () => {
    process.env.JF_LSCACHE_ENABLED = "0";
    const res = await fetch(`${base}/about`, { headers: { Cookie: "jf_session=signed-token" } });
    expect(res.headers.get("x-litespeed-cache-control")).toBeNull();
    expect(res.headers.get("x-litespeed-tag")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("sends no LiteSpeed headers when LiteSpeed is not in front", async () => {
    process.env.JF_LITESPEED = "0";
    const res = await fetch(`${base}/api/content`);
    expect(res.headers.get("x-litespeed-cache-control")).toBeNull();
  });
});
