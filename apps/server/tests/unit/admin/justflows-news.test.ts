// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = new Map<string, unknown>();
vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (siteId: string, key: string) => settings.get(`${siteId}|${key}`) ?? null,
  setSiteSetting: async (siteId: string, key: string, value: unknown) => void settings.set(`${siteId}|${key}`, value),
}));

const { BLOCKED_LINK_LABELS, eligibleNews, newsForAudience, isAllowedNewsLink, isAllowedNewsMedia, loadJustflowsNews, MAX_SHOWN_ITEMS, NEWS_ENABLED_KEY, NEWS_STORE_KEY, NEWS_URL, parseNewsFeed, refreshJustflowsNews, visibleNews } = await import(
  "../../../src/lib/admin/justflows-news.js"
);

/** A blocked operator host, built from the label so the address is not written here. */
const OPERATOR = `${[...BLOCKED_LINK_LABELS][0]}.justflows.com`;

const item = (id: string, extra: Record<string, unknown> = {}) => ({ id, kind: "news", title: { en: `Title ${id}`, nl: `Titel ${id}` }, text: "Body text", ...extra });

function respond(body: unknown, status = 200) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

beforeEach(() => settings.clear());

describe("news links", () => {
  it("allows justflows.com, its public subdomains and admin pages", () => {
    expect(isAllowedNewsLink("https://justflows.com/cloud")).toBe(true);
    expect(isAllowedNewsLink("https://blog.justflows.com/posts/1-1")).toBe(true);
    expect(isAllowedNewsLink("/admin/marketplace")).toBe(true);
    expect(isAllowedNewsLink("/admin/plugins?tab=get")).toBe(true);
  });

  it("refuses the platform domain, other sites, plain http, credentials and tricks", () => {
    expect(BLOCKED_LINK_LABELS.size).toBeGreaterThan(0);
    for (const label of BLOCKED_LINK_LABELS) {
      expect(isAllowedNewsLink(`https://${label}.justflows.com/admin`)).toBe(false);
      expect(isAllowedNewsLink(`https://${label.toUpperCase()}.JUSTFLOWS.COM/admin`)).toBe(false);
    }
    expect(isAllowedNewsLink("https://evil.example/justflows.com")).toBe(false);
    expect(isAllowedNewsLink("https://justflows.com.evil.example/")).toBe(false);
    expect(isAllowedNewsLink("http://justflows.com/")).toBe(false);
    expect(isAllowedNewsLink("https://user:pw@justflows.com/")).toBe(false);
    expect(isAllowedNewsLink("javascript:alert(1)")).toBe(false);
    expect(isAllowedNewsLink("/admin/../login")).toBe(false);
    expect(isAllowedNewsLink("//evil.example")).toBe(false);
  });
});

describe("parsing the feed", () => {
  it("keeps well-formed items and leaves out the rest", () => {
    const items = parseNewsFeed({
      items: [
        item("ok", { link: "https://justflows.com/a", linkLabel: "Read" }),
        item("bad-kind", { kind: "ad" }),
        item("bad-link", { link: `https://${OPERATOR}/x` }),
        item("Bad_Id"),
        item("too-long", { text: "x".repeat(401) }),
        item("bad-date", { startsAt: "tomorrow" }),
        item("ok"),
        { ...item("extra"), html: "<script>" },
      ],
    });
    expect(items?.map((entry) => entry.id)).toEqual(["ok", "extra"]);
    expect(items?.[1]).not.toHaveProperty("html");
  });

  it("keeps an item's audience, and leaves out an unknown one", () => {
    const items = parseNewsFeed({ items: [item("all", { audience: "all" }), item("subs", { audience: "subsites" }), item("bad", { audience: "everyone" })] });
    expect(items?.map((entry) => [entry.id, entry.audience])).toEqual([
      ["all", "all"],
      ["subs", "subsites"],
    ]);
  });

  it("is not a feed without an items list", () => {
    expect(parseNewsFeed(null)).toBeNull();
    expect(parseNewsFeed({ items: "nope" })).toBeNull();
  });
});

describe("cover images and full posts", () => {
  const IMG = "https://api.justflows.com/v1/admin/news/media/0123456789abcdef0123456789abcdef.png";
  const post = [
    { type: "heading", level: 2, text: "What is new" },
    { type: "paragraph", content: [{ text: "One editor for " }, { text: "every", bold: true }, { text: " type. " }, { text: "Read the docs", href: "https://justflows.com/docs" }] },
    { type: "image", src: IMG, alt: "The new Home", caption: "Home in 1.1" },
    { type: "list", ordered: false, items: [[{ text: "Lighter" }], [{ text: "Faster", italic: true }]] },
    { type: "quote", content: [{ text: "Calmer." }], attribution: "Dirk" },
    { type: "buttons", buttons: [{ label: "Update now", href: "/admin/settings/updates", primary: true }] },
    { type: "divider" },
  ];

  it("only accepts images the gateway serves for news", () => {
    expect(isAllowedNewsMedia(IMG)).toBe(true);
    expect(isAllowedNewsMedia(IMG.replace(".png", ".jpg"))).toBe(true);
    expect(isAllowedNewsMedia(IMG.replace(".png", ".svg"))).toBe(false);
    expect(isAllowedNewsMedia(`https://${OPERATOR}/uploads/a.png`)).toBe(false);
    expect(isAllowedNewsMedia("https://api.justflows.com/v1/admin/news/media/../../x.png")).toBe(false);
    expect(isAllowedNewsMedia("http://api.justflows.com/v1/admin/news/media/0123456789abcdef0123456789abcdef.png")).toBe(false);
    expect(isAllowedNewsMedia("https://api.justflows.com.evil.example/v1/admin/news/media/0123456789abcdef0123456789abcdef.png")).toBe(false);
  });

  it("keeps a cover image and a full post per language", () => {
    const [parsed] = parseNewsFeed({ items: [item("rich", { image: { src: IMG, alt: { en: "Home", nl: "Start" } }, body: { en: post, nl: post } })] })!;
    expect(parsed!.image).toEqual({ src: IMG, alt: { en: "Home", nl: "Start" } });
    expect(parsed!.body?.en).toHaveLength(post.length);
    expect(parsed!.body?.nl?.[1]).toEqual(post[1]);
  });

  it("leaves out an item whose post or image breaks the rules, and strips what it does not know", () => {
    const bad = (body: unknown[]) => item("x", { body: { en: body } });
    const items = parseNewsFeed({
      items: [
        bad([{ type: "html", html: "<script>alert(1)</script>" }]),
        bad([{ type: "paragraph", content: [{ text: "x", href: "https://evil.example" }] }]),
        bad([{ type: "paragraph", content: [{ text: "x", href: "javascript:alert(1)" }] }]),
        bad([{ type: "image", src: "https://evil.example/a.png", alt: "" }]),
        bad([{ type: "buttons", buttons: [{ label: "Go", href: `https://${OPERATOR}`, primary: true }] }]),
        bad([{ type: "heading", level: 1, text: "Too big" }]),
        bad(Array.from({ length: 61 }, () => ({ type: "divider" }))),
        bad([]),
        item("bad-cover", { image: { src: "https://evil.example/a.png" } }),
        item("ok", { body: { en: [{ type: "paragraph", content: [{ text: "Hi", onclick: "x" }], style: "x" }] } }),
      ],
    })!;
    expect(items.map((entry) => entry.id)).toEqual(["ok"]);
    expect(items[0]!.body?.en?.[0]).toEqual({ type: "paragraph", content: [{ text: "Hi" }] });
  });
});

describe("what Home shows", () => {
  const now = new Date("2026-12-02T12:00:00Z");

  it("leaves out items outside their dates, for other versions, or dismissed, and shows at most three", () => {
    const items = parseNewsFeed({
      items: [
        item("past", { endsAt: "2026-12-01T00:00:00Z" }),
        item("future", { startsAt: "2026-12-03T00:00:00Z" }),
        item("old-core", { maxVersion: "1.0.9" }),
        item("this-core", { minVersion: "1.1.0", maxVersion: "1.1.9" }),
        item("dismissed"),
        item("a"),
        item("b"),
        item("c"),
      ],
    })!;
    const shown = visibleNews(items, { now, coreVersion: "1.1.0", dismissed: ["dismissed"] });
    expect(shown.map((entry) => entry.id)).toEqual(["this-core", "a", "b"]);
    expect(shown).toHaveLength(MAX_SHOWN_ITEMS);
  });

  it("lists dismissed items as eligible, without the limit Home has", () => {
    const items = parseNewsFeed({ items: [item("a"), item("b"), item("c"), item("d"), item("past", { endsAt: "2026-12-01T00:00:00Z" })] })!;
    expect(eligibleNews(items, { now, coreVersion: "1.1.0" }).map((entry) => entry.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("shows only unversioned items when the core version is unknown", () => {
    const items = parseNewsFeed({ items: [item("versioned", { minVersion: "1.0.0" }), item("open")] })!;
    expect(visibleNews(items, { now, coreVersion: "unknown", dismissed: [] }).map((entry) => entry.id)).toEqual(["open"]);
  });
});

describe("refreshing", () => {
  it("fetches the fixed address with nothing about the site, and stores the items", async () => {
    const { fetchImpl, calls } = respond({ items: [item("a")] });
    expect(await refreshJustflowsNews("root", fetchImpl)).toBe("stored");
    expect(calls[0]!.url).toBe(NEWS_URL);
    expect(new URL(calls[0]!.url).search).toBe("");
    expect(Object.keys((calls[0]!.init?.headers ?? {}) as Record<string, string>)).toEqual(["accept"]);
    expect((await loadJustflowsNews("root")).map((entry) => entry.id)).toEqual(["a"]);
  });

  it("keeps what is stored when the answer is not a feed", async () => {
    settings.set(`root|${NEWS_STORE_KEY}`, { items: [item("kept")] });
    expect(await refreshJustflowsNews("root", respond({ nope: true }).fetchImpl)).toBe("kept");
    expect((await loadJustflowsNews("root")).map((entry) => entry.id)).toEqual(["kept"]);
    await expect(refreshJustflowsNews("root", respond({}, 502).fetchImpl)).rejects.toThrow(/502/);
    expect((await loadJustflowsNews("root")).map((entry) => entry.id)).toEqual(["kept"]);
  });

  it("does not fetch when the owner turned news off", async () => {
    settings.set(`root|${NEWS_ENABLED_KEY}`, false);
    const owner = respond({ items: [item("a")] });
    expect(await refreshJustflowsNews("root", owner.fetchImpl)).toBe("skipped");
    expect(owner.calls).toHaveLength(0);
  });
});

describe("audience", () => {
  it("shows the root items without an audience and for every site, and other sites those for subsites and every site", () => {
    const rootOnly = {};
    const subsites = { audience: "subsites" as const };
    const all = { audience: "all" as const };
    expect([rootOnly, subsites, all].map((entry) => newsForAudience(entry, true))).toEqual([true, false, true]);
    expect([rootOnly, subsites, all].map((entry) => newsForAudience(entry, false))).toEqual([false, true, true]);
  });
});
