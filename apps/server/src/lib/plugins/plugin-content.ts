// SPDX-License-Identifier: MIT

import { randomUUID } from "node:crypto";
import type { PluginContentApi, PluginPublishedEntry, PluginPublishedPage } from "@justflows/sdk";
import {
  ContentTypeCacheControlSchema,
  ContentTypeFieldsSchema,
  ContentTypeSlugSchema,
  isBuiltinContentTypeSlug,
  normalizeContentTypeSlug,
  resolveEntryIndexing,
} from "@justflows/content";
import { sanitizeBlockDocument } from "@justflows/blocks";
import { getDb } from "../database/db.js";
import { pluginCallSiteId } from "./request-site.js";
import { contentPermalink, contentPermalinks } from "../navigation/permalinks-db.js";
import { normalizeFields, serializeContentRow } from "../content/content-api.js";
import { getAnonymousVisibilityScope } from "../content/visibility-scope.js";
import { errorPageMatcher } from "../rendering/error-pages.js";
import { createContentType, getContentTypeBySlug, getContentTypeSettingsMap, listContentTypes } from "../content/content-types-db.js";
import { getDefaultLocale } from "../i18n/languages-db.js";
import { clearHomePagesIfMatch } from "../content/home-page.js";
import { clearBlogPagesIfMatch } from "../content/blog-page.js";
import { clearErrorPagesIfMatch } from "../rendering/error-pages.js";
import { invalidateContentCache } from "../content/content-public.js";
import { deleteRecordsCreatedBy } from "../content/delete-created-by.js";
import {
  getPluginHostItem,
  PLUGIN_HOST_CONTENT_TYPES_ITEM,
  setPluginHostItem,
} from "./plugin-kv.js";
import { sqlTimestamp as now } from "../database/sql-time.js";

/** Cache policy stored on a new page. An empty value inherits the type default. */
/** "Don't index" by the entry's own choice or its type's, and always for a page chosen as an error page. */
async function isNoindexEntry(
  siteId: string,
  typeSettings: Parameters<typeof resolveEntryIndexing>[0],
  entry: { id: string; translationGroupId?: string | null; fields?: Record<string, unknown> | null },
): Promise<boolean> {
  if (resolveEntryIndexing(typeSettings, entry.fields) === "noindex") return true;
  return (await errorPageMatcher(siteId))(entry);
}

function pageFields(cacheControl: string | undefined, indexing?: "index" | "noindex"): Record<string, string> {
  const fields: Record<string, string> = indexing === "index" || indexing === "noindex" ? { indexing } : {};
  if (cacheControl === undefined) return fields;
  const parsed = ContentTypeCacheControlSchema.parse(cacheControl);
  return parsed ? { ...fields, cacheControl: parsed } : fields;
}

/**
 * Give an existing plugin page, and its translations, the plugin's indexing
 * choice where the owner has not made one, so pages created before the option
 * still get it in every language.
 */
async function adoptIndexing(
  db: Awaited<ReturnType<typeof getDb>>,
  siteId: string,
  id: string,
  indexing: "index" | "noindex" | undefined,
): Promise<void> {
  if (indexing !== "index" && indexing !== "noindex") return;
  const rows = await db.query<{ id: string; fields: unknown }>(
    `SELECT id, fields FROM content
     WHERE site_id = ? AND (id = ? OR translation_group_id = (SELECT COALESCE(translation_group_id, id) FROM content WHERE id = ? AND site_id = ?))
     LIMIT 100`,
    [siteId, id, id, siteId],
  );
  for (const row of rows) {
    const fields = normalizeFields(row.fields);
    if (fields.indexing === "index" || fields.indexing === "noindex") continue;
    await db.run("UPDATE content SET fields = ? WHERE id = ? AND site_id = ?", [JSON.stringify({ ...fields, indexing }), row.id, siteId]);
  }
}

/**
 * Trash another type that still occupies this slug. The account page can then
 * take `/my-tickets` after it lived as a public page.
 */
async function retireSameSlug(
  db: Awaited<ReturnType<typeof getDb>>,
  siteId: string,
  slug: string,
  locale: string,
  keepType: string,
  retireTypes: string[] | undefined,
): Promise<void> {
  const types = [...new Set((retireTypes ?? [])
    .map((value) => {
      const parsed = ContentTypeSlugSchema.safeParse(normalizeContentTypeSlug(value));
      return parsed.success ? parsed.data : "";
    })
    .filter((value) => value && value !== keepType && value !== "post"))];
  if (types.length === 0) return;
  const placeholders = types.map(() => "?").join(", ");
  const rows = await db.query<{ id: string; type: string }>(
    `SELECT id, type FROM content WHERE site_id = ? AND slug = ? AND locale = ? AND trashed_at IS NULL AND type IN (${placeholders})`,
    [siteId, slug, locale, ...types],
  );
  if (rows.length === 0) return;
  const timestamp = now();
  for (const row of rows) {
    await db.run(
      "UPDATE content SET original_slug = slug, original_status = status, slug = ?, status = 'trashed', publish_on = NULL, unpublish_on = NULL, trashed_at = ?, updated_at = ? WHERE id = ? AND site_id = ?",
      [`${row.type}-trash-${row.id}`, timestamp, timestamp, row.id, siteId],
    );
  }
  await invalidateContentCache();
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 200);
}

/**
 * One entry per translation group: the `locale` version, else whichever other
 * version the query let through (the default-locale original). Keeps the
 * newest-first order of each group's first row.
 */
function preferLocale<T extends { id: string; locale: string; translationGroupId: string | null }>(
  entries: T[],
  locale: string,
): T[] {
  const chosen = new Map<string, T>();
  for (const entry of entries) {
    const group = entry.translationGroupId ?? entry.id;
    const current = chosen.get(group);
    if (!current || (current.locale !== locale && entry.locale === locale)) chosen.set(group, entry);
  }
  /** Keep the listing order, so the last entry of a page is a valid `after` cursor. */
  const order = new Map(entries.map((entry, index) => [entry, index]));
  return [...chosen.values()].sort((a, b) => order.get(a)! - order.get(b)!);
}

/** Optional expiry timestamp a plugin or import may have stored on a content row. */
function expiryTimestamp(fields: Record<string, unknown>): number | null {
  for (const key of ["expiresAt", "expiryDate", "unpublishAt"]) {
    const raw = fields[key];
    if (typeof raw === "string" && raw.trim()) {
      const parsed = Date.parse(raw);
      if (!Number.isNaN(parsed)) return parsed;
    }
  }
  return null;
}

async function resolveAuthorId(
  siteId: string,
  username: string,
): Promise<string | null> {
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    "SELECT id FROM users WHERE site_id = ? AND username = ? LIMIT 1",
    [siteId, username],
  );
  return rows[0] ? String(rows[0].id) : null;
}

async function authorNames(siteId: string, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Map();
  const db = await getDb();
  const rows = await db.query<{ id: string; display_name: string; username: string }>(
    `SELECT id, display_name, username FROM users
     WHERE site_id = ? AND id IN (${unique.map(() => "?").join(", ")})`,
    [siteId, ...unique],
  );
  return new Map(rows.map((row) => [String(row.id), row.display_name || row.username]));
}

/** Published, not scheduled for later, and not expired. */
function liveNow(entry: { publishedAt: string | null; fields: Record<string, unknown> }, now: number): boolean {
  if (entry.publishedAt) {
    const published = Date.parse(entry.publishedAt);
    if (!Number.isNaN(published) && published > now) return false;
  }
  const expiry = expiryTimestamp(entry.fields);
  return expiry === null || expiry > now;
}

export function createPluginContentApi(pluginId: string, activatedSiteId: string): PluginContentApi {
  return {
    async getPublished(query) {
      const siteId = pluginCallSiteId(activatedSiteId);
      const type = query.type.trim();
      const slug = query.slug.trim();
      if (!type || !slug) return null;
      const db = await getDb();
      const defaultLocale = await getDefaultLocale(siteId);
      const rows = await db.query<Record<string, unknown>>(
        "SELECT * FROM content WHERE site_id = ? AND type = ? AND slug = ? AND status = 'published' AND locale = ? LIMIT 1",
        [siteId, type, slug, defaultLocale],
      );
      let row = rows[0] ?? null;
      if (!row) return null;
      /** Plugins build feeds and other shared output here, so they always read as a stranger. */
      if (!(await getAnonymousVisibilityScope(siteId)).allows(serializeContentRow(row))) return null;
      // A translation keeps the original's group but may have its own slug.
      const locale = query.locale?.trim();
      const group = row["translation_group_id"] == null ? String(row["id"]) : String(row["translation_group_id"]);
      if (locale && locale !== defaultLocale) {
        const translated = await db.query<Record<string, unknown>>(
          "SELECT * FROM content WHERE site_id = ? AND translation_group_id = ? AND locale = ? AND status = 'published' LIMIT 1",
          [siteId, group, locale],
        );
        if (translated[0] && liveNow(serializeContentRow(translated[0]), Date.now())) row = translated[0];
      }
      const entry = serializeContentRow(row);
      if (!liveNow(entry, Date.now())) return null;
      const names = await authorNames(siteId, entry.authorId ? [entry.authorId] : []);
      const page: PluginPublishedPage = {
        id: entry.id,
        type: entry.type,
        title: entry.title,
        slug: entry.slug,
        locale: entry.locale,
        translationGroupId: entry.translationGroupId ?? entry.id,
        excerpt: entry.excerpt,
        fields: entry.fields,
        authorId: entry.authorId,
        authorName: (entry.authorId && names.get(entry.authorId)) || null,
        publishedAt: entry.publishedAt,
        updatedAt: entry.updatedAt,
        createdAt: entry.createdAt,
        path: await contentPermalink(entry),
        ...((await isNoindexEntry(siteId, (await getContentTypeSettingsMap(siteId)).get(entry.type), entry)) ? { noindex: true as const } : {}),
        blocks: Array.isArray(entry.blocks?.blocks) ? entry.blocks.blocks : [],
      };
      return page;
    },

    async listTypes() {
      const siteId = pluginCallSiteId(activatedSiteId);
      return (await listContentTypes(siteId)).map((type) => ({
        slug: type.slug,
        label: type.label,
        pluralLabel: type.settings.pluralLabel ?? "",
        labels: { ...(type.settings.localeLabels ?? {}) },
      }));
    },

    async listPublished(query = {}) {
      const siteId = pluginCallSiteId(activatedSiteId);
      const limit = Math.min(Math.max(Math.floor(query.limit ?? 20), 1), 200);
      const types = (query.types ?? []).map((slug) => slug.trim()).filter(Boolean);
      const authorId =
        query.authorId ??
        (query.authorUsername ? await resolveAuthorId(siteId, query.authorUsername) : undefined);
      if (query.authorUsername && !authorId) return [];

      const db = await getDb();
      const anonymous = (await getAnonymousVisibilityScope(siteId)).sql();
      const params: (string | number)[] = [siteId, ...anonymous.params];
      let sql = `SELECT * FROM content WHERE site_id = ? AND status = 'published' AND ${anonymous.sql}`;
      if (types.length) {
        sql += ` AND type IN (${types.map(() => "?").join(", ")})`;
        params.push(...types);
      }
      const defaultLocale = query.locale && query.fallback ? await getDefaultLocale(siteId) : null;
      if (query.locale && defaultLocale && defaultLocale !== query.locale) {
        sql += " AND locale IN (?, ?)";
        params.push(query.locale, defaultLocale);
      } else if (query.locale) {
        sql += " AND locale = ?";
        params.push(query.locale);
      }
      if (authorId) {
        sql += " AND author_id = ?";
        params.push(authorId);
      }
      const ids = [...new Set((query.ids ?? []).map((id) => String(id).trim()).filter(Boolean))].slice(0, 200);
      if (query.ids !== undefined) {
        if (!ids.length) return [];
        sql += ` AND id IN (${ids.map(() => "?").join(", ")})`;
        params.push(...ids);
      }
      /**
       * Keyset paging on the listing order, so a page never skips or repeats
       * an entry when new ones are published in between. `after` names the
       * last entry of the previous page; its sort key is read back here.
       */
      const sortKey = "COALESCE(published_at, created_at)";
      let cursor: { key: unknown; id: string } | null = null;
      if (query.after !== undefined) {
        const [row] = await db.query<{ k: unknown; id: string }>(
          `SELECT ${sortKey} AS k, id FROM content WHERE site_id = ? AND id = ?`,
          [siteId, String(query.after)],
        );
        if (!row) throw new Error("listPublished: unknown `after` entry");
        cursor = { key: row.k, id: String(row.id) };
      }
      /** Over-fetch, and read on while scheduled or expired rows dropped in JS leave the page short. */
      const batch = Math.min(limit * 3, 600);
      const now = Date.now();
      const visible: ReturnType<typeof serializeContentRow>[] = [];
      for (let round = 0; round < 10 && (defaultLocale ? preferLocale(visible, query.locale!) : visible).length < limit; round++) {
        let pageSql = sql;
        const pageParams = [...params];
        if (cursor) {
          pageSql += ` AND (${sortKey} < ? OR (${sortKey} = ? AND id < ?))`;
          pageParams.push(cursor.key as string, cursor.key as string, cursor.id);
        }
        pageSql += ` ORDER BY ${sortKey} DESC, id DESC LIMIT ?`;
        pageParams.push(batch);
        const rows = await db.query<Record<string, unknown>>(pageSql, pageParams);
        for (const row of rows) {
          const entry = serializeContentRow(row);
          if (!query.includeScheduled && entry.publishedAt) {
            const published = Date.parse(entry.publishedAt);
            if (!Number.isNaN(published) && published > now) continue;
          }
          const expiry = expiryTimestamp(entry.fields);
          if (expiry === null || expiry > now) visible.push(entry);
        }
        if (rows.length < batch) break;
        const last = rows[rows.length - 1]!;
        cursor = { key: last.published_at ?? last.created_at, id: String(last.id) };
      }
      const entries = (defaultLocale ? preferLocale(visible, query.locale!) : visible).slice(0, limit);

      const names = await authorNames(
        siteId,
        entries.map((entry) => entry.authorId ?? ""),
      );

      const paths = await contentPermalinks(entries);
      const typeSettings = entries.length ? await getContentTypeSettingsMap(siteId) : new Map();
      const isErrorPage = entries.length ? await errorPageMatcher(siteId) : () => false;
      return entries.map<PluginPublishedEntry>((entry, index) => ({
        id: entry.id,
        type: entry.type,
        title: entry.title,
        slug: entry.slug,
        locale: entry.locale,
        translationGroupId: entry.translationGroupId ?? entry.id,
        excerpt: entry.excerpt,
        fields: entry.fields,
        authorId: entry.authorId,
        authorName: (entry.authorId && names.get(entry.authorId)) || null,
        publishedAt: entry.publishedAt,
        updatedAt: entry.updatedAt,
        createdAt: entry.createdAt,
        ...(paths[index] ? { path: paths[index] } : {}),
        ...(isErrorPage(entry) || resolveEntryIndexing(typeSettings.get(entry.type), entry.fields) === "noindex" ? { noindex: true as const } : {}),
      }));
    },

    async ensureType(input) {
      const siteId = pluginCallSiteId(activatedSiteId);
      const slug = normalizeContentTypeSlug(ContentTypeSlugSchema.parse(input.slug));
      if (isBuiltinContentTypeSlug(slug)) {
        throw new Error(`Cannot recreate a built-in content type "${slug}"`);
      }
      const existing = await getContentTypeBySlug(slug, siteId);
      if (existing) {
        await rememberPluginContentType(pluginId, siteId, slug);
        return { created: false, id: existing.id, slug: existing.slug };
      }
      const fields = ContentTypeFieldsSchema.parse(input.fields ?? []);
      try {
        const created = await createContentType(siteId, {
          slug,
          label: input.label.trim(),
          description: input.description ?? "",
          fields,
        });
        await rememberPluginContentType(pluginId, siteId, slug);
        return { created: true, id: created.id, slug: created.slug };
      } catch (err) {
        const raced = await getContentTypeBySlug(slug, siteId);
        if (raced) {
          await rememberPluginContentType(pluginId, siteId, slug);
          return { created: false, id: raced.id, slug: raced.slug };
        }
        throw err;
      }
    },

    async ensurePage(input) {
      const siteId = pluginCallSiteId(activatedSiteId);
      const type = normalizeContentTypeSlug(ContentTypeSlugSchema.parse(input.type));
      const registered = await getContentTypeBySlug(type, siteId);
      if (!registered) {
        throw new Error(`Unknown content type "${type}"`);
      }
      const slug = slugify(input.slug || input.title);
      if (!slug) throw new Error("Page slug is required");
      const locale = await getDefaultLocale(siteId);
      const db = await getDb();
      const aliases = (input.aliases ?? [])
        .map((value) => slugify(value))
        .filter((value) => value && value !== slug);

      async function findId(candidate: string): Promise<string | undefined> {
        const rows = await db.query<{ id: string }>(
          "SELECT id FROM content WHERE site_id = ? AND type = ? AND slug = ? AND locale = ? LIMIT 1",
          [siteId, type, candidate, locale],
        );
        return rows[0]?.id;
      }

      let existingId = await findId(slug);
      for (const alias of aliases) {
        if (existingId) break;
        existingId = await findId(alias);
      }

      if (existingId) {
        const timestamp = now();
        try {
          await db.run(
            "UPDATE content SET title = ?, slug = ?, excerpt = ?, updated_at = ? WHERE id = ? AND site_id = ?",
            [input.title, slug, input.excerpt ?? null, timestamp, existingId, siteId],
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (!/unique|duplicate/i.test(message)) throw err;
          await db.run(
            "UPDATE content SET title = ?, excerpt = ?, updated_at = ? WHERE id = ? AND site_id = ?",
            [input.title, input.excerpt ?? null, timestamp, existingId, siteId],
          );
          await adoptIndexing(db, siteId, existingId, input.indexing);
          await invalidateContentCache();
          await retireSameSlug(db, siteId, slug, locale, type, input.retireTypes);
          return { created: false, id: existingId, slug };
        }
        await adoptIndexing(db, siteId, existingId, input.indexing);
        await invalidateContentCache();
        await retireSameSlug(db, siteId, slug, locale, type, input.retireTypes);
        return { created: false, id: existingId, slug };
      }

      if (input.create === false) {
        return { created: false, id: "", slug };
      }

      const { enforceQuota } = await import("../tenancy/quotas.js");
      const quota = await enforceQuota("content", siteId, 1);
      if (quota) throw new Error(quota.error);

      const status = input.status === "published" ? "published" : "draft";
      const id = randomUUID();
      const timestamp = now();
      try {
        await db.run(
          `INSERT INTO content (id, site_id, type, title, slug, locale, translation_group_id, excerpt, blocks, fields, status, author_id, published_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            siteId,
            type,
            input.title,
            slug,
            locale,
            id,
            input.excerpt ?? null,
            JSON.stringify(sanitizeBlockDocument(input.blocks ?? { version: 1, blocks: [] })),
            JSON.stringify(pageFields(input.cacheControl, input.indexing)),
            status,
            null,
            status === "published" ? timestamp : null,
            timestamp,
            timestamp,
          ],
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (/unique|duplicate/i.test(message)) {
          const raced = await db.query<{ id: string }>(
            "SELECT id FROM content WHERE site_id = ? AND type = ? AND slug = ? AND locale = ? LIMIT 1",
            [siteId, type, slug, locale],
          );
          if (raced[0]) {
            await retireSameSlug(db, siteId, slug, locale, type, input.retireTypes);
            return { created: false, id: raced[0].id, slug };
          }
        }
        throw err;
      }
      await invalidateContentCache();
      await retireSameSlug(db, siteId, slug, locale, type, input.retireTypes);
      return { created: true, id, slug };
    },

    async deleteType(inputSlug) {
      const siteId = pluginCallSiteId(activatedSiteId);
      return deletePluginOwnedContentType(siteId, inputSlug);
    },

    async deletePages(input) {
      const siteId = pluginCallSiteId(activatedSiteId);
      return deleteContentPages(siteId, input.type, input.slug);
    },

    deleteCreatedBy(userId) {
      return deleteRecordsCreatedBy(pluginCallSiteId(activatedSiteId), userId);
    },
  };
}

export function contentTypeSlugsFromManifest(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const raw = (value as Record<string, unknown>)["contentTypes"];
  if (!Array.isArray(raw)) return [];
  const slugs: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const parsed = ContentTypeSlugSchema.safeParse(normalizeContentTypeSlug(item));
    if (!parsed.success || isBuiltinContentTypeSlug(parsed.data)) continue;
    if (!slugs.includes(parsed.data)) slugs.push(parsed.data);
  }
  return slugs;
}

async function rememberPluginContentType(pluginId: string, siteId: string, slug: string): Promise<void> {
  const current = (await getPluginHostItem<string[]>(pluginId, siteId, PLUGIN_HOST_CONTENT_TYPES_ITEM)) ?? [];
  if (current.includes(slug)) return;
  await setPluginHostItem(pluginId, siteId, PLUGIN_HOST_CONTENT_TYPES_ITEM, [...current, slug]);
}

/** Delete every CMS entry of this type, then the type. Refuses built-in slugs. */
export async function deletePluginOwnedContentType(
  siteId: string,
  slugInput: string,
): Promise<{ pages: number; typeDeleted: boolean }> {
  const slug = normalizeContentTypeSlug(ContentTypeSlugSchema.parse(slugInput));
  if (isBuiltinContentTypeSlug(slug)) {
    throw new Error(`Cannot delete a built-in content type "${slug}"`);
  }
  const db = await getDb();
  const rows = await db.query<{ id: string }>(
    "SELECT id FROM content WHERE site_id = ? AND type = ?",
    [siteId, slug],
  );
  const contentIds = new Set(rows.map((row) => row.id));
  await clearHomePagesIfMatch(siteId, contentIds);
  await clearBlogPagesIfMatch(siteId, contentIds);
  await clearErrorPagesIfMatch(siteId, contentIds);
  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(", ");
    await db.run(
      `DELETE FROM revisions WHERE site_id = ? AND content_id IN (${placeholders})`,
      [siteId, ...rows.map((row) => row.id)],
    );
  }
  await db.run("DELETE FROM content WHERE site_id = ? AND type = ?", [siteId, slug]);
  const existing = await getContentTypeBySlug(slug, siteId);
  let typeDeleted = false;
  if (existing && !existing.builtin) {
    await db.run("DELETE FROM content_types WHERE site_id = ? AND slug = ?", [siteId, slug]);
    typeDeleted = true;
  }
  if (rows.length > 0 || typeDeleted) {
    await invalidateContentCache();
  }
  return { pages: rows.length, typeDeleted };
}

/**
 * Permanently remove one slug, including trash and every translation.
 * Built-in types are allowed: the type itself is not removed.
 */
export async function deleteContentPages(siteId: string, typeInput: string, slugInput: string): Promise<{ deleted: number }> {
  const type = normalizeContentTypeSlug(ContentTypeSlugSchema.parse(typeInput));
  const slug = slugify(slugInput);
  if (!slug) return { deleted: 0 };
  const db = await getDb();
  const seeds = await db.query<{ id: string; type: string; translation_group_id: string | null }>(
    "SELECT id, type, translation_group_id FROM content WHERE site_id = ? AND type = ? AND (slug = ? OR original_slug = ?)",
    [siteId, type, slug, slug],
  );
  const ids = new Map<string, string>();
  for (const row of seeds) ids.set(row.id, row.type);
  const groups = [...new Set(seeds.map((row) => row.translation_group_id).filter((id): id is string => !!id))];
  if (groups.length > 0) {
    const placeholders = groups.map(() => "?").join(", ");
    const siblings = await db.query<{ id: string; type: string }>(
      `SELECT id, type FROM content WHERE site_id = ? AND translation_group_id IN (${placeholders})`,
      [siteId, ...groups],
    );
    for (const row of siblings) ids.set(row.id, row.type);
  }
  const contentIds = [...ids.keys()];
  if (contentIds.length === 0) return { deleted: 0 };
  const idSet = new Set(contentIds);
  await clearHomePagesIfMatch(siteId, idSet);
  await clearBlogPagesIfMatch(siteId, idSet);
  await clearErrorPagesIfMatch(siteId, idSet);
  const placeholders = contentIds.map(() => "?").join(", ");
  await db.run(
    `DELETE FROM revisions WHERE site_id = ? AND content_id IN (${placeholders})`,
    [siteId, ...contentIds],
  );
  await db.run(
    `DELETE FROM content WHERE site_id = ? AND id IN (${placeholders})`,
    [siteId, ...contentIds],
  );
  await invalidateContentCache();
  const search = await import("../search/search-db.js");
  if (typeof search.indexSearchContent === "function") {
    for (const id of contentIds) {
      await Promise.resolve(search.indexSearchContent(siteId, id)).catch(() => undefined);
    }
  }
  return { deleted: contentIds.length };
}
