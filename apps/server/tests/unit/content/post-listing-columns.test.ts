// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

const sql = vi.hoisted(() => [] as string[]);

vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async (text: string) => {
      sql.push(text);
      if (/COUNT\(\*\)/.test(text)) return [{ total: 1 }];
      return [{
        id: "p1", site_id: "site", type: "post", title: "Hello", slug: "hello", locale: "en",
        translation_group_id: null, status: "published", author_id: null, excerpt: "Short",
        fields: JSON.stringify({ featuredImage: "/uploads/site/a.jpg" }),
        published_at: "2026-01-01 00:00:00", created_at: "2026-01-01 00:00:00", updated_at: "2026-01-01 00:00:00",
      }];
    },
  }),
}));
vi.mock("../../../src/lib/content/visibility-scope.js", () => ({
  getVisibilityScope: async () => ({ restricted: true, sql: () => ({ sql: "1 = 1", params: [] }) }),
  getAnonymousVisibilityScope: async () => ({ allows: () => true }),
}));

import { listPublishedPostsPage } from "../../../src/lib/content/content-public.js";

describe("published post listing", () => {
  it("reads the card's excerpt and featured image, never the post body", async () => {
    const page = await listPublishedPostsPage("site", "en", { limit: 10, offset: 0 });
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ title: "Hello", excerpt: "Short", fields: { featuredImage: "/uploads/site/a.jpg" } });
    const list = sql.find((text) => /ORDER BY published_at/.test(text))!;
    expect(list).toMatch(/\bexcerpt\b/);
    expect(list).toMatch(/\bfields\b/);
    expect(list).not.toMatch(/SELECT \*/);
    expect(list).not.toMatch(/\bblocks\b/);
  });
});
