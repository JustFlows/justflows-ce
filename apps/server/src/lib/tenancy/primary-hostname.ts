// SPDX-License-Identifier: MIT

import { getControlDb } from "../database/db.js";

/**
 * The site's active primary address as stored (lower case), never as a
 * request named it. Null when the site has none, or on a single-site install
 * without the domain tables.
 */
export async function primarySiteHostname(siteId: string): Promise<string | null> {
  try {
    const db = await getControlDb();
    const rows = await db.query<{ hostname: string }>(
      "SELECT hostname FROM site_domains WHERE site_id = ? AND is_primary = ? AND status = 'active' ORDER BY created_at ASC LIMIT 1",
      [siteId, true],
    );
    const hostname = rows[0] ? String(rows[0].hostname).trim().toLowerCase() : "";
    return hostname || null;
  } catch {
    return null;
  }
}

/**
 * The host a site is reached on when no request names one (background jobs):
 * its primary address, else its oldest active domain. Null when the site has
 * no active domain at all, which makes it unreachable.
 */
export async function siteHostname(siteId: string): Promise<string | null> {
  try {
    const db = await getControlDb();
    const rows = await db.query<{ hostname: string }>(
      "SELECT hostname FROM site_domains WHERE site_id = ? AND status = 'active' ORDER BY is_primary DESC, created_at ASC LIMIT 1",
      [siteId],
    );
    const hostname = rows[0] ? String(rows[0].hostname).trim().toLowerCase() : "";
    return hostname || null;
  } catch {
    return null;
  }
}
