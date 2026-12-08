// SPDX-License-Identifier: MIT
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  base: "justflows.com",
}));

vi.mock("../../../src/lib/database/db.js", () => ({ getControlDb: async () => ({ query: mocks.query }) }));
vi.mock("../../../src/lib/tenancy/saas-settings.js", () => ({ platformBaseDomain: async () => mocks.base }));

const { listPublicSubdomains, SUBDOMAIN_SITEMAP_PAGE_SIZE } = await import("../../../src/lib/tenancy/public-subdomains.js");

beforeEach(() => {
  mocks.query.mockReset();
  mocks.base = "justflows.com";
});

it("returns nothing when the platform has no base domain", async () => {
  mocks.base = "";
  await expect(listPublicSubdomains(1, true)).resolves.toEqual({ page: 1, pages: 0, total: 0, urls: [] });
  expect(mocks.query).not.toHaveBeenCalled();
});

it("lists only counted subdomain homepages and keeps custom hosts out of the page", async () => {
  mocks.query
    .mockResolvedValueOnce([{ id: "root" }])
    .mockResolvedValueOnce([{ total: 2 }])
    .mockResolvedValueOnce([
      { hostname: "Acme.Justflows.com", updated_at: "2026-11-01T12:00:00.000Z" },
      { hostname: "shop.example.com", updated_at: "2026-11-02T12:00:00.000Z" },
    ]);

  const page = await listPublicSubdomains(1);
  expect(page).toEqual({
    page: 1,
    pages: 1,
    total: 2,
    urls: [{ loc: "https://acme.justflows.com", lastmod: "2026-11-01" }],
  });
  const countSql = String(mocks.query.mock.calls[1]?.[0]);
  expect(countSql).toContain("d.kind = 'subdomain'");
  expect(countSql).not.toContain("d.is_primary");
  expect(countSql).toContain("s.id <> ?");
  expect(mocks.query.mock.calls[1]?.[1]).toEqual(["root", "%.justflows.com"]);
});

it("asks for the next sitemap page after the first 10,000 sites", async () => {
  mocks.query
    .mockResolvedValueOnce([{ id: "root" }])
    .mockResolvedValueOnce([{ total: SUBDOMAIN_SITEMAP_PAGE_SIZE + 1 }])
    .mockResolvedValueOnce([{ hostname: "zeta.justflows.com", updated_at: "2026-11-03" }]);

  const page = await listPublicSubdomains(2);
  expect(page.pages).toBe(2);
  expect(page.urls).toEqual([{ loc: "https://zeta.justflows.com", lastmod: "2026-11-03" }]);
  expect(mocks.query.mock.calls[2]?.[1]).toEqual(["root", "%.justflows.com", SUBDOMAIN_SITEMAP_PAGE_SIZE, SUBDOMAIN_SITEMAP_PAGE_SIZE]);
});

it("does not read a page when only the count is needed", async () => {
  mocks.query.mockResolvedValueOnce([{ id: "root" }]).mockResolvedValueOnce([{ total: 3 }]);
  await expect(listPublicSubdomains(1, true)).resolves.toMatchObject({ pages: 1, total: 3, urls: [] });
  expect(mocks.query).toHaveBeenCalledTimes(2);
});
