// SPDX-License-Identifier: MIT
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const site = vi.hoisted(() => ({ id: "" }));

vi.mock("../../../src/lib/settings/site-settings.js", () => ({ getSiteId: async () => site.id }));
vi.mock("../../../src/lib/settings/site-visibility.js", () => ({
  isSitePublic: async () => true,
  isSiteClosed: async () => false,
  canViewUnpublishedSite: async () => false,
}));
vi.mock("../../../src/lib/i18n/languages-db.js", () => ({
  resolveContentLocale: async () => "en-US",
  getDefaultLocale: async () => "en-US",
  getActiveLocaleCodes: async () => ["en-US"],
}));
vi.mock("../../../src/lib/content/visibility-scope.js", () => {
  const open = { restricted: false, allows: () => true, sql: () => ({ sql: "1 = 1", params: [] }) };
  return {
    getVisibilityScope: async () => open,
    getAnonymousVisibilityScope: async () => open,
    isOpenToEveryone: async () => true,
  };
});
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({ has: () => false }),
}));
vi.mock("../../../src/lib/navigation/permalinks-db.js", () => ({
  createContentPermalinkResolver: async () => async (content: { slug: string }) =>
    `/${content.slug}`,
  contentPermalink: async (content: { slug: string }) => `/${content.slug}`,
}));

import { getDb } from "../../../src/lib/database/db.js";
import { runAllMigrations, type DbDriver } from "../../../src/lib/database/run-migrations.js";
import router from "../../../src/routes/public/public-api.js";

/** Opt in only with a disposable database; never uses the developer's installed site. */
const enabled =
  process.env.PUBLIC_CURSOR_TEST_DATABASE === "1" && process.env.DB_NAME === "public_cursor_test";

/**
 * `/api/v1/content` sorted newest first but paged with `id > cursor`, so a
 * client walking the pages saw some entries twice and never saw others. This
 * walks every page on a real database, with tied publish times and entries
 * that have none, and requires each published entry exactly once, in order.
 */
describe.skipIf(!enabled)("public content API cursor on a real database", () => {
  let server: Server;
  let base = "";
  const expected: string[] = [];

  beforeAll(async () => {
    const db = await getDb();
    const driver = process.env.DB_DRIVER as DbDriver;
    await runAllMigrations(db, driver);
    site.id = randomUUID();
    const tenantId = randomUUID();
    await db.run(
      "INSERT INTO tenants (id, slug, name, status) VALUES (?, ?, 'Cursor test', 'active')",
      [tenantId, `t-${tenantId}`],
    );
    await db.run("INSERT INTO sites (id, tenant_id, name, url) VALUES (?, ?, 'Cursor test', ?)", [
      site.id,
      tenantId,
      `https://${site.id}.example`,
    ]);
    await db.run(
      "INSERT INTO content_types (id, site_id, slug, label, description, is_builtin, fields) VALUES (?, ?, 'post', 'Post', '', ?, '[]')",
      [randomUUID(), site.id, driver === "postgres" ? true : 1],
    );

    /**
     * Groups of entries sharing one publish time (ties need the id
     * tie-breaker), plus entries without published_at, which sort by
     * created_at. The draft must never appear.
     */
    const rows: Array<{ published: string | null; created: string; status: string }> = [];
    for (let day = 1; day <= 4; day++) {
      for (let i = 0; i < 5; i++) {
        rows.push({
          published: `2026-01-0${day} 12:00:00`,
          created: "2025-12-01 00:00:00",
          status: "published",
        });
      }
    }
    for (const created of ["2026-01-02 12:00:00", "2026-01-03 08:00:00", "2025-06-01 00:00:00"]) {
      rows.push({ published: null, created, status: "published" });
    }
    rows.push({
      published: "2026-01-02 12:00:00",
      created: "2025-12-01 00:00:00",
      status: "draft",
    });

    const inserted: Array<{ id: string; key: string; status: string }> = [];
    for (const [i, row] of rows.entries()) {
      const id = randomUUID();
      await db.run(
        "INSERT INTO content (id, site_id, type, title, slug, locale, status, blocks, fields, published_at, created_at, updated_at) VALUES (?, ?, 'post', ?, ?, 'en-US', ?, ?, '{}', ?, ?, ?)",
        [
          id,
          site.id,
          `Post ${i}`,
          `post-${i}`,
          row.status,
          '{"version":1,"blocks":[]}',
          row.published,
          row.created,
          row.created,
        ],
      );
      inserted.push({ id, key: row.published ?? row.created, status: row.status });
    }
    expected.push(
      ...inserted
        .filter((row) => row.status === "published")
        .sort((a, b) => (a.key === b.key ? (a.id < b.id ? 1 : -1) : a.key < b.key ? 1 : -1))
        .map((row) => row.id),
    );

    const app = express();
    app.use(router);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await (await getDb()).close();
  });

  async function page(
    query: string,
  ): Promise<{ items: Array<{ id: string }>; nextCursor: string | null }> {
    const res = await fetch(`${base}/content?type=post&${query}`);
    expect(res.status).toBe(200);
    return (await res.json()) as { items: Array<{ id: string }>; nextCursor: string | null };
  }

  it("returns every published entry exactly once across pages, newest first", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 20; guard++) {
      const body = await page(`limit=4${cursor ? `&cursor=${cursor}` : ""}`);
      seen.push(...body.items.map((item) => item.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual(expected);
  });

  it("orders one large page the same way", async () => {
    const body = await page("limit=100");
    expect(body.items.map((item) => item.id)).toEqual(expected);
    expect(body.nextCursor).toBeNull();
  });
});
