// SPDX-License-Identifier: MIT

import { getDb } from "../database/db.js";
import { deleteSiteSetting, getSiteSetting, setSiteSetting } from "../settings/site-settings.js";
import { revalidateOnUpdate } from "../cache/cache-revalidate.js";
import { parseBlogPageId as parsePageId } from "./blog-page.js";
import { serializeContentRow } from "./content-api.js";
import { getAnonymousVisibilityScope } from "./visibility-scope.js";

export const PRIVACY_PAGE_SETTING_KEY = "privacy_page_id";

/** The site's privacy policy, as a plugin links to it next to a consent checkbox. */
export interface PrivacyPolicyLink {
  /** Absolute when the site has a public origin, otherwise a site-root path. */
  url: string;
  /** Site-root path, language prefix included. */
  path: string;
  title: string;
  /** Language of the page linked: the one asked for, or the original's when that has no translation. */
  locale: string;
}

export async function getPrivacyPageId(siteId: string): Promise<string | null> {
  return parsePageId(await getSiteSetting<unknown>(siteId, PRIVACY_PAGE_SETTING_KEY));
}

/**
 * Mark a page as the site's privacy policy, or stop (`null`). Like the blog
 * page this changes no routing: plugins read it to link to the policy next to
 * a consent checkbox, in the visitor's language.
 */
export async function setPrivacyPageId(siteId: string, contentId: string | null): Promise<string | null> {
  if (!contentId) {
    await deleteSiteSetting(siteId, PRIVACY_PAGE_SETTING_KEY);
    await revalidateOnUpdate("settings");
    return null;
  }
  const parsed = parsePageId(contentId);
  if (!parsed) throw new Error("Invalid privacy page id");
  const db = await getDb();
  const [row] = await db.query<{ id: string; type: string }>("SELECT id, type FROM content WHERE id = ? AND site_id = ? LIMIT 1", [parsed, siteId]);
  if (!row) throw new Error("Page not found");
  if (row.type !== "page") throw new Error("Privacy policy must be a page");
  await setSiteSetting(siteId, PRIVACY_PAGE_SETTING_KEY, parsed);
  await revalidateOnUpdate("settings");
  return parsed;
}

/**
 * The privacy policy page in `locale`: its published translation, else the
 * published original. Null when none is set, or the page is not published or
 * not public (a deleted or unpublished page simply stops being linked).
 */
export async function resolvePrivacyPolicy(siteId: string, locale: string | undefined, origin: string): Promise<PrivacyPolicyLink | null> {
  const id = await getPrivacyPageId(siteId);
  if (!id) return null;
  const db = await getDb();
  const [original] = await db.query<Record<string, unknown>>(
    "SELECT * FROM content WHERE id = ? AND site_id = ? AND trashed_at IS NULL LIMIT 1",
    [id, siteId],
  );
  if (!original) return null;
  let row: Record<string, unknown> | undefined;
  if (locale && String(original["locale"] ?? "") !== locale) {
    const group = original["translation_group_id"] == null ? id : String(original["translation_group_id"]);
    [row] = await db.query<Record<string, unknown>>(
      "SELECT * FROM content WHERE site_id = ? AND translation_group_id = ? AND locale = ? AND status = 'published' AND trashed_at IS NULL LIMIT 1",
      [siteId, group, locale],
    );
  }
  if (!row && original["status"] === "published") row = original;
  if (!row) return null;
  const entry = serializeContentRow(row);
  if (!(await getAnonymousVisibilityScope(siteId)).allows(entry)) return null;
  const { contentPermalink } = await import("../navigation/permalinks-db.js");
  const path = await contentPermalink(entry);
  return { url: `${origin.replace(/\/+$/, "")}${path}`, path, title: entry.title, locale: entry.locale };
}
