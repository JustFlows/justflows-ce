// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();

vi.mock("../../../src/lib/content/visibility-scope.js", () => {
  const open = { restricted: false, allows: () => true, sql: () => ({ sql: "1 = 1", params: [] }) };
  return { getVisibilityScope: async () => open, getAnonymousVisibilityScope: async () => open, isOpenToEveryone: async () => true };
});
vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => ({ query, run: vi.fn() }) }));
vi.mock("../../../src/lib/i18n/languages-db.js", () => ({ getDefaultLocale: async () => "en-US" }));

const typeSettings = vi.hoisted(() => ({ current: new Map<string, unknown>() }));
vi.mock("../../../src/lib/content/content-types-db.js", () => ({
  createContentType: vi.fn(),
  getContentTypeBySlug: vi.fn(),
  getContentTypeSettingsMap: async () => typeSettings.current,
}));
/** Permalinks follow the site's structure; here, a blog base keeps them apart from the slug. */
vi.mock("../../../src/lib/navigation/permalinks-db.js", () => ({
  contentPermalink: async (item: { slug: string; locale: string }) => `/${item.locale === "en-US" ? "" : `${item.locale}/`}blog/${item.slug}`,
  contentPermalinks: async (items: Array<{ slug: string; locale: string }>) => items.map((item) => `/${item.locale === "en-US" ? "" : `${item.locale}/`}blog/${item.slug}`),
}));
import { createPluginContentApi } from "../../../src/lib/plugins/plugin-content.js";

interface Row {
  id: string;
  published_at: string;
  created_at: string;
  fields: string;
}

/** Forty posts, newest first by id `p39` … `p00`, one per day. */
const rows: Row[] = Array.from({ length: 40 }, (_, i) => ({
  id: `p${String(i).padStart(2, "0")}`,
  published_at: `2026-01-${String(1 + Math.floor(i / 2)).padStart(2, "0")} 00:00:${String(i % 2).padStart(2, "0")}`,
  created_at: "2026-01-01 00:00:00",
  fields: "{}",
}));

/**
 * Answers the two queries `listPublished` sends: the cursor lookup, and a
 * keyset page in `COALESCE(published_at, created_at) DESC, id DESC` order.
 */
function fakeDb(sql: string, params: unknown[]): Array<Record<string, unknown>> {
  if (sql.includes("AS k, id FROM content")) {
    const row = rows.find((r) => r.id === params[1]);
    return row ? [{ k: row.published_at, id: row.id }] : [];
  }
  const ordered = [...rows].sort((a, b) => (a.published_at === b.published_at ? b.id.localeCompare(a.id) : b.published_at.localeCompare(a.published_at)));
  const limit = Number(params[params.length - 1]);
  let after = ordered;
  if (sql.includes(" AND id IN (")) {
    const wanted = new Set(params.filter((p) => typeof p === "string" && /^p\d\d$/.test(p)));
    after = after.filter((r) => wanted.has(r.id));
  }
  if (sql.includes("id < ?")) {
    const [key, , id] = params.slice(-4, -1) as string[];
    after = ordered.filter((r) => r.published_at < key! || (r.published_at === key && r.id < id!));
  }
  return after.slice(0, limit).map((r) => ({
    ...r, site_id: "site-1", type: "post", title: r.id, slug: r.id, locale: "en-US", status: "published",
    excerpt: null, author_id: null, updated_at: r.published_at,
  }));
}

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string, params: unknown[]) => fakeDb(sql, params));
  for (const row of rows) row.fields = "{}";
  typeSettings.current = new Map();
});

describe("ctx.content.listPublished paging", () => {
  it("reads every entry exactly once, page by page, with `after`", async () => {
    const api = createPluginContentApi("justflows.store", "site-1");
    const seen: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await api.listPublished({ limit: 15, ...(after ? { after } : {}) });
      seen.push(...page.map((entry) => entry.id));
      if (page.length < 15) break;
      after = page[page.length - 1]!.id;
    }
    expect(seen).toHaveLength(40);
    expect(new Set(seen).size).toBe(40);
    expect(seen[0]).toBe("p39");
    const first = await api.listPublished({ limit: 1 });
    expect(first[0]?.path).toBe("/blog/p39");
    expect(seen[39]).toBe("p00");
  });

  it("keeps reading when expired entries would leave a page short", async () => {
    /** Thirty of the newest posts have expired: the over-fetch alone would return a short page. */
    for (const row of rows.slice(10)) row.fields = JSON.stringify({ expiresAt: "2000-01-01T00:00:00Z" });
    const api = createPluginContentApi("justflows.store", "site-1");
    const page = await api.listPublished({ limit: 5 });
    expect(page.map((entry) => entry.id)).toEqual(["p09", "p08", "p07", "p06", "p05"]);
    const rest = await api.listPublished({ limit: 5, after: "p05" });
    expect(rest.map((entry) => entry.id)).toEqual(["p04", "p03", "p02", "p01", "p00"]);
  });

  it("throws for an `after` entry the site does not have", async () => {
    const api = createPluginContentApi("justflows.store", "site-1");
    await expect(api.listPublished({ after: "missing" })).rejects.toThrow(/unknown `after`/);
  });

  it("reads only the entries asked for with `ids`", async () => {
    const api = createPluginContentApi("justflows.store", "site-1");
    expect((await api.listPublished({ ids: ["p03", "p07"] })).map((entry) => entry.id)).toEqual(["p07", "p03"]);
    expect(await api.listPublished({ ids: [] })).toEqual([]);
  });

  it("flags Don't index entries, set on the entry or on its type", async () => {
    const { resolveContentTypeSettings } = await import("@justflows/content");
    rows[39]!.fields = JSON.stringify({ indexing: "noindex" });
    const api = createPluginContentApi("justflows.store", "site-1");
    const [first, second] = await api.listPublished({ limit: 2 });
    expect(first?.noindex).toBe(true);
    expect(second?.noindex).toBeUndefined();
    typeSettings.current = new Map([["post", resolveContentTypeSettings("post", { indexing: "noindex" })]]);
    expect((await api.listPublished({ limit: 1, after: "p39" }))[0]?.noindex).toBe(true);
  });
});
