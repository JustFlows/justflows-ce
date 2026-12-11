// SPDX-License-Identifier: MIT
import { getDb } from "../../database/db.js";
import { createContentEntry, publishRow, type ContentActor } from "../../content/content-write.js";
import { createTerm, ensureBuiltinTaxonomies, listTerms, setContentTerms } from "../../content/taxonomies-db.js";
import { MEDIA_ALLOWED_TYPES, storeMediaUpload, updateMediaMetadata } from "../../media/media-write.js";
import { maxUploadBytes } from "../../media/media-quota.js";
import { guardedFetch, readLimited } from "../../ai/safe-fetch.js";
import { listRedirects, redirectContext, saveRedirects } from "../../navigation/redirects-db.js";
import type { RedirectInput } from "../../navigation/redirects.js";
import { createMenu, getMenuBySlug, listMenus, updateMenu, validateMenuTreeShape, getEffectiveMenuDesign, type MenuItem } from "../../navigation/menus-db.js";
import { isAllowedNavUrl } from "../../navigation/nav-url.js";
import { getPermalinkState, taxonomyPermalink } from "../../navigation/permalinks-db.js";
import { getDefaultLocale } from "../../i18n/languages-db.js";
import { setHomePageId } from "../../content/home-page.js";
import { setBlogPageId } from "../../content/blog-page.js";
import { getActiveTheme } from "../../themes/themes-db.js";
import { defaultModsFromSchema, getThemeMods, mergeMods, publishThemeMods, schemaWithThemeControls, type ThemeMods } from "../../themes/theme-customize.js";
import { applySettingsChange } from "../../settings/settings-admin.js";
import { getSiteHeaderLibrary, publishSiteHeaderLibrary } from "../../rendering/site-header.js";
import { DEFAULT_PAGE_HEADER } from "../../rendering/page-header.js";
import { publishTemplatePart } from "../../rendering/template-parts.js";
import { withImportedFontCss } from "./site-design.js";
import { revalidateOnUpdate } from "../../cache/cache-revalidate.js";
import { randomUUID } from "node:crypto";
import { ImportItemError, type ImportedEntry, type ImportMenuItem, type ImportStore } from "./importer.js";
import { mimeTypeForPath } from "./media-urls.js";

/**
 * The database-backed `ImportStore`. Every write goes through the same
 * functions the admin and the management API use, so hooks, quotas, slug
 * rules, sanitising, media checks and the outbound-URL guard all apply.
 */
/** The type to store a download as: the server's, unless it is generic and the extension says more. */
export function downloadMimeType(header: string, url: string): string {
  const declared = header.split(";")[0]!.trim().toLowerCase();
  if (MEDIA_ALLOWED_TYPES.has(declared)) return declared;
  return mimeTypeForPath(new URL(url).pathname) ?? declared;
}

function isQuotaError(body: unknown): boolean {
  const code = (body as { code?: unknown } | null)?.code;
  return code === "quota_exceeded" || code === "quota_unavailable" || code === "feature_disabled";
}

function errorOf(body: unknown, fallback: string): string {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === "string" ? error : fallback;
}

/**
 * Import menu links as stored menu items. A custom link the menu editor would
 * refuse (`javascript:`, data URLs…) is left out, with its children.
 */
export function toMenuItems(items: ImportMenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const item of items) {
    if (item.type === "custom" && !isAllowedNavUrl(item.url ?? "")) continue;
    out.push({
      id: randomUUID(),
      label: item.label.slice(0, 200),
      type: item.type,
      ...(item.url !== undefined ? { url: item.url } : {}),
      ...(item.contentId ? { contentId: item.contentId } : {}),
      ...(item.target ? { target: item.target } : {}),
      ...(item.children.length ? { children: toMenuItems(item.children) } : {}),
    });
  }
  return out;
}

/** WordPress dates to the database's timestamp text. */
function sqlTime(iso: string): string | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}

/** The header library entry a WordPress import writes; importing again replaces it. */
export const IMPORTED_HEADER_ID = "wordpress-import";

export function createImportStore(actor: ContentActor): ImportStore {
  const siteId = actor.siteId;

  return {
    async importedEntries() {
      const db = await getDb();
      const rows = await db.query<{ id: string; type: string; status: string; fields: unknown }>(
        "SELECT id, type, status, fields FROM content WHERE site_id = ? AND trashed_at IS NULL AND type IN ('post', 'page')",
        [siteId],
      );
      const found = new Map<string, ImportedEntry>();
      for (const row of rows) {
        let fields: unknown = row.fields;
        if (typeof fields === "string") {
          try {
            fields = JSON.parse(fields);
          } catch {
            continue;
          }
        }
        const from = (fields as { importedFrom?: { source?: unknown; guid?: unknown } } | null)?.importedFrom;
        if (from?.source === "wordpress" && typeof from.guid === "string") {
          found.set(from.guid, { id: String(row.id), type: String(row.type), status: String(row.status) });
        }
      }
      return found;
    },

    async userIdForEmail(email) {
      const db = await getDb();
      const rows = await db.query<{ id: string }>("SELECT id FROM users WHERE site_id = ? AND LOWER(email) = ? LIMIT 1", [
        siteId,
        email.trim().toLowerCase(),
      ]);
      return rows[0] ? String(rows[0].id) : null;
    },

    async terms(taxonomy) {
      await ensureBuiltinTaxonomies(siteId);
      return new Map((await listTerms(siteId, taxonomy)).map((term) => [term.slug, term.id]));
    },

    async createTerm(taxonomy, term) {
      const created = await createTerm(siteId, taxonomy, {
        name: term.name.slice(0, 255),
        description: term.description.slice(0, 2000),
        parentId: taxonomy === "category" ? term.parentId : null,
        ...(term.slug ? { slug: term.slug } : {}),
      });
      return created.id;
    },

    async existingMedia(filenames) {
      const found = new Map<string, { id: string; url: string }>();
      if (!filenames.length) return found;
      const db = await getDb();
      for (let at = 0; at < filenames.length; at += 200) {
        const chunk = filenames.slice(at, at + 200);
        const rows = await db.query<{ id: string; url: string; filename: string }>(
          `SELECT id, url, filename FROM media WHERE site_id = ? AND trashed_at IS NULL AND filename IN (${chunk.map(() => "?").join(", ")})`,
          [siteId, ...chunk],
        );
        for (const row of rows) found.set(String(row.filename), { id: String(row.id), url: String(row.url) });
      }
      return found;
    },

    async download(url) {
      /** Never with allowPrivate: an export must not be able to read the server's own network. */
      const response = await guardedFetch(url, { timeoutMs: 60_000 });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await readLimited(response, maxUploadBytes());
      return { data, mimeType: downloadMimeType(response.headers.get("content-type") ?? "", response.url || url) };
    },

    async storeMedia(file, meta) {
      const result = await storeMediaUpload(
        { originalname: file.filename, mimetype: file.mimeType, size: file.data.length, buffer: file.data },
        { siteId, userId: actor.userId, role: actor.role },
      );
      if (result.status >= 400) throw new ImportItemError(errorOf(result.body, "Upload refused"), result.status === 413 || isQuotaError(result.body));
      const body = result.body as { id: string; url: string };
      if (meta.alt || meta.caption) {
        await updateMediaMetadata(body.id, { siteId, userId: actor.userId, role: actor.role }, {
          ...(meta.alt ? { altText: meta.alt } : {}),
          ...(meta.caption ? { caption: meta.caption } : {}),
        });
      }
      return { id: body.id, url: body.url };
    },

    async createEntry(entry) {
      const result = await createContentEntry(
        {
          type: entry.type,
          title: entry.title.slice(0, 500),
          ...(entry.slug ? { slug: entry.slug } : {}),
          ...(entry.excerpt ? { excerpt: entry.excerpt } : {}),
          blocks: entry.blocks,
          fields: entry.fields,
        },
        actor,
      );
      if (result.status >= 400) throw new ImportItemError(errorOf(result.body, "Could not create the entry"), isQuotaError(result.body));
      const id = String((result.body as { id: string }).id);
      const publishedAt = sqlTime(entry.publishedAt);
      if (publishedAt || entry.authorId) {
        const db = await getDb();
        const sets: string[] = [];
        const params: string[] = [];
        if (publishedAt) {
          sets.push("published_at = ?");
          params.push(publishedAt);
        }
        if (entry.authorId) {
          sets.push("author_id = ?");
          params.push(entry.authorId);
        }
        await db.run(`UPDATE content SET ${sets.join(", ")} WHERE id = ? AND site_id = ?`, [...params, id, siteId]);
      }
      return id;
    },

    async publishEntry(id) {
      const db = await getDb();
      const rows = await db.query<Record<string, unknown>>("SELECT * FROM content WHERE id = ? AND site_id = ? LIMIT 1", [id, siteId]);
      if (!rows[0]) throw new Error("Entry not found");
      let failure: string | null = null;
      await publishRow(rows[0], {}, actor, {
        json: () => undefined,
        status: (code: number) => ({
          json: (body: unknown) => {
            if (code >= 400) failure = errorOf(body, `HTTP ${code}`);
          },
        }),
      });
      if (failure) throw new Error(failure);
    },

    async setTerms(id, type, terms) {
      await setContentTerms(siteId, { id, type }, terms);
    },

    async paths(ids) {
      const context = await redirectContext(siteId);
      const wanted = new Set(ids);
      const byId = new Map(context.content.filter((item) => wanted.has(item.id)).map((item) => [item.id, item.path]));
      const taken = new Set<string>([...context.canonicalPaths, ...(await listRedirects(siteId)).map((rule) => rule.source)]);
      return { byId, taken };
    },

    async menuSlugs() {
      return new Set((await listMenus(siteId)).map((menu) => menu.slug));
    },

    async createMenu(menu) {
      if (await getMenuBySlug(siteId, menu.slug)) throw new Error("A menu with this slug already exists");
      const created = await createMenu(siteId, menu.slug, menu.name.slice(0, 200));
      const items = toMenuItems(menu.items);
      validateMenuTreeShape(items, getEffectiveMenuDesign(created, false));
      await updateMenu(siteId, menu.slug, { items });
      await revalidateOnUpdate("menus");
    },

    async termPath(taxonomy, slug) {
      await ensureBuiltinTaxonomies(siteId);
      if (!(await listTerms(siteId, taxonomy)).some((term) => term.slug === slug)) return null;
      const [state, defaultLocale] = await Promise.all([getPermalinkState(siteId), getDefaultLocale(siteId)]);
      return taxonomyPermalink({ slug, taxonomy }, defaultLocale, state.settings, defaultLocale);
    },

    async setHomePage(id) {
      await setHomePageId(siteId, id);
    },

    async setBlogPage(id) {
      await setBlogPageId(siteId, id);
    },

    async saveThemeDesign(patch, fontCss) {
      const theme = await getActiveTheme(siteId);
      if (!theme) throw new Error("No active theme");
      const defaults = defaultModsFromSchema(schemaWithThemeControls(theme.manifest), theme.css_variables);
      const current = mergeMods(defaults, (await getThemeMods(theme.theme_id, false)) ?? {});
      const additionalCss = withImportedFontCss(String(current.advanced?.["additionalCss"] ?? ""), fontCss);
      const mods = mergeMods(current, { ...(patch as ThemeMods), advanced: { ...(current.advanced ?? {}), additionalCss } });
      await publishThemeMods(theme.theme_id, mods);
      await revalidateOnUpdate("theme");
    },

    async saveSiteIdentity(identity) {
      const result = await applySettingsChange(
        {
          ...(identity.title ? { site_name: identity.title.slice(0, 255) } : {}),
          ...(identity.tagline !== undefined ? { site_description: identity.tagline.slice(0, 1000) } : {}),
          ...(identity.faviconUrl ? { favicon_url: identity.faviconUrl } : {}),
        },
        { siteId, userId: actor.userId, role: actor.role },
      );
      if (result.status >= 400) throw new Error(errorOf(result.body, "Could not save the site settings"));
    },

    async saveDefaultHeader(header) {
      const library = await getSiteHeaderLibrary(siteId, false);
      const entry = {
        id: IMPORTED_HEADER_ID,
        name: "Imported from WordPress",
        base: {
          ...DEFAULT_PAGE_HEADER,
          showLogo: header.showLogo,
          showTitle: header.showTitle,
          menuMode: header.menuSlug ? ("menu" as const) : ("inherit" as const),
          menuSlug: header.menuSlug ?? "",
          background: header.background,
        },
        overrides: {},
        updatedAt: new Date().toISOString(),
      };
      const entries = library.entries.filter((item) => item.id !== IMPORTED_HEADER_ID);
      await publishSiteHeaderLibrary(siteId, { ...library, defaultId: IMPORTED_HEADER_ID, entries: [entry, ...entries] });
      await revalidateOnUpdate("theme");
    },

    async saveFooter(blocks) {
      await publishTemplatePart(siteId, "footer", blocks);
      await revalidateOnUpdate("theme");
    },

    async saveRedirects(rules: RedirectInput[]) {
      let saved = 0;
      for (let at = 0; at < rules.length; at += 500) {
        const chunk = rules.slice(at, at + 500);
        try {
          saved += (await saveRedirects(siteId, chunk)).length;
        } catch {
          /** One bad rule refuses the whole batch; save the rest one at a time. */
          for (const rule of chunk) {
            try {
              saved += (await saveRedirects(siteId, [rule])).length;
            } catch {
              /** Skipped: conflicts with a platform route or an existing redirect. */
            }
          }
        }
      }
      return saved;
    },
  };
}
