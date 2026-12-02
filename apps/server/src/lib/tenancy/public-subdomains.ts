// SPDX-License-Identifier: MIT

import { getControlDb } from "../database/db.js";
import { normalizeHostname, siteDomainKind } from "./host.js";
import { platformBaseDomain } from "./saas-settings.js";

/** One sitemap file stays well under the 50,000 URL protocol limit. */
export const SUBDOMAIN_SITEMAP_PAGE_SIZE = 10_000;

export interface PublicSubdomainUrl {
  loc: string;
  lastmod?: string;
}

export interface PublicSubdomainPage {
  page: number;
  pages: number;
  total: number;
  urls: PublicSubdomainUrl[];
}

const EMPTY: PublicSubdomainPage = { page: 1, pages: 0, total: 0, urls: [] };

/**
 * Active customer homepages whose primary address is a subdomain of the
 * platform base domain. Custom domains, the installation root, and any site
 * that is not active are left out. `summary` skips the URL page.
 */
export async function listPublicSubdomains(page: number, summary = false): Promise<PublicSubdomainPage> {
  const base = normalizeHostname(await platformBaseDomain());
  if (!base) return EMPTY;

  const db = await getControlDb();
  const roots = await db.query<{ id: string }>(
    "SELECT id FROM sites WHERE status <> 'deleted' ORDER BY created_at ASC, id ASC LIMIT 1",
  );
  const rootId = roots[0] ? String(roots[0].id) : "";
  if (!rootId) return EMPTY;

  const pattern = `%.${base.replace(/[%_]/g, "")}`;
  const where = `d.is_primary = ?
     AND d.kind = 'subdomain'
     AND d.status = 'active'
     AND s.status = 'active'
     AND t.status = 'active'
     AND s.id <> ?
     AND d.hostname LIKE ?`;
  const from = `FROM site_domains d
     JOIN sites s ON s.id = d.site_id
     JOIN tenants t ON t.id = s.tenant_id
     WHERE ${where}`;
  const params = [true, rootId, pattern] as const;

  const counts = await db.query<{ total: number | string }>(`SELECT COUNT(*) AS total ${from}`, [...params]);
  let total = Number(counts[0]?.total ?? 0);
  if (!Number.isFinite(total) || total < 0) total = 0;
  const pages = total === 0 ? 0 : Math.ceil(total / SUBDOMAIN_SITEMAP_PAGE_SIZE);
  const requested = Math.max(Math.floor(page) || 1, 1);
  if (summary || pages === 0 || requested > pages) return { page: requested, pages, total, urls: [] };

  const offset = (requested - 1) * SUBDOMAIN_SITEMAP_PAGE_SIZE;
  const listed = await db.query<{ hostname: string; updated_at: unknown }>(
    `SELECT d.hostname, s.updated_at ${from} ORDER BY d.hostname ASC LIMIT ? OFFSET ?`,
    [...params, SUBDOMAIN_SITEMAP_PAGE_SIZE, offset],
  );
  const urls = listed.flatMap((row) => {
    const hostname = normalizeHostname(String(row.hostname));
    if (siteDomainKind(hostname, base) !== "subdomain") return [];
    const lastmod = sitemapDate(row.updated_at);
    return [{ loc: `https://${hostname}`, ...(lastmod ? { lastmod } : {}) }];
  });
  return { page: requested, pages, total, urls };
}

function sitemapDate(value: unknown): string | undefined {
  const date = value instanceof Date ? value : new Date(typeof value === "string" || typeof value === "number" ? value : "");
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}
