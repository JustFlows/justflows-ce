// SPDX-License-Identifier: MIT

import { getContentTypeSettingsMap } from "../content/content-types-db.js";
import { isExcludedPath } from "../static-export/exclusions.js";
import { accountPageExclusions } from "../account/pages.js";
import { slashPath } from "../navigation/permalinks.js";
import { createContentPermalinkResolver, getPermalinkState, listPermalinkTerms, taxonomyPermalink } from "../navigation/permalinks-db.js";
import { getHomeContent } from "../content/home-page.js";
import { listPublishedContentRefs } from "../content/content-public.js";
import { getAnonymousVisibilityScope } from "../content/visibility-scope.js";
import { getDefaultLocale } from "../i18n/languages-db.js";
import { localePath } from "../i18n/locales.js";
import { siteOrigin } from "./site-origin.js";
import { escapeHtml as esc } from "@justflows/sdk";

/** Most URLs one sitemap file may list (sitemaps.org protocol). */
export const SITEMAP_MAX_URLS = 50_000;

/** Byte budget per file, under the protocol's 50 MB so long slugs never exceed it. */
export const SITEMAP_MAX_BYTES = 45 * 1024 * 1024;

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** One `<url>` line of a urlset. */
function urlEntry(loc: string): string {
  return `  <url><loc>${esc(loc)}</loc></url>`;
}

function urlsetXml(locs: readonly string[]): string {
  return `${XML_HEAD}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locs.map(urlEntry).join("\n")}\n</urlset>\n`;
}

/**
 * Split URLs into sitemap files in order, each within both the URL count and
 * the byte budget. Always returns at least one (possibly empty) page.
 */
export function paginateSitemap(
  locs: readonly string[],
  maxUrls = SITEMAP_MAX_URLS,
  maxBytes = SITEMAP_MAX_BYTES,
): string[][] {
  const overhead = Buffer.byteLength(urlsetXml([]));
  const pages: string[][] = [[]];
  let bytes = overhead;
  for (const loc of locs) {
    const size = Buffer.byteLength(urlEntry(loc)) + 1;
    const page = pages[pages.length - 1]!;
    if (page.length > 0 && (page.length >= maxUrls || bytes + size > maxBytes)) {
      pages.push([loc]);
      bytes = overhead + size;
    } else {
      page.push(loc);
      bytes += size;
    }
  }
  return pages;
}

/**
 * `/sitemap.xml`, or one numbered file of it (`/sitemap-<n>.xml`).
 *
 * Up to {@link SITEMAP_MAX_URLS} URLs, `/sitemap.xml` is the urlset itself, as
 * before. Above that, search engines expect a sitemap index: `/sitemap.xml`
 * lists `/sitemap-1.xml` … `/sitemap-<n>.xml`, each a urlset within the
 * protocol's limits. Returns null for a file number that does not exist.
 */
export async function buildSitemapXml(siteId: string): Promise<string>;
export async function buildSitemapXml(siteId: string, page: number): Promise<string | null>;
export async function buildSitemapXml(siteId: string, page?: number): Promise<string | null> {
  const origin = siteOrigin();
  const pages = paginateSitemap(await sitemapLocations(siteId, origin));
  if (page === undefined) {
    if (pages.length === 1) return urlsetXml(pages[0]!);
    const entries = pages.map((_, index) => {
      const loc = `${origin}/sitemap-${index + 1}.xml`;
      return `  <sitemap><loc>${esc(loc)}</loc></sitemap>`;
    });
    return `${XML_HEAD}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</sitemapindex>\n`;
  }
  /** A single-file sitemap has no numbered files; /sitemap.xml is the only one. */
  if (pages.length === 1 || !Number.isInteger(page) || page < 1 || page > pages.length) return null;
  return urlsetXml(pages[page - 1]!);
}

/**
 * Every URL the sitemap lists, without any SEO plugin: the home page, every
 * published entry whose type is included in search engines, and term
 * archives. Plugins add paths through `seo.sitemapPaths`; private account
 * pages are always left out.
 */
async function sitemapLocations(siteId: string, origin: string): Promise<string[]> {
  const defaultLocale = await getDefaultLocale(siteId);
  const typeSettings = await getContentTypeSettingsMap(siteId);
  const published = (await listPublishedContentRefs(siteId)).filter(item => typeSettings.get(item.type)?.seo !== false);
  const home = await getHomeContent(siteId, defaultLocale, false);
  const state = await getPermalinkState(siteId);
  const permalinks = state.settings;
  const terms = await listPermalinkTerms(siteId);
  const resolvePermalink = await createContentPermalinkResolver(siteId, {
    state, defaultLocale, terms, homes: new Map([[defaultLocale, home]]),
  });
  const scope = await getAnonymousVisibilityScope(siteId);
  const homeListed = !home || (typeSettings.get(home.type)?.seo !== false && scope.allows(home));
  const paths = new Set<string>(homeListed ? ["/"] : []);

  for (const item of published) {
    const isHome =
      home &&
      (item.id === home.id ||
        (item.translationGroupId && item.translationGroupId === home.translationGroupId));
    const pagePath = isHome || item.slug === "home" || item.slug === "" ? "/" : `/${item.slug}`;
    paths.add(isHome || pagePath === "/" ? slashPath(localePath(item.locale, "/", defaultLocale), permalinks.trailingSlash) : await resolvePermalink(item));
  }

  const localeByContent = new Map(published.map((item) => [item.id, item.locale]));
  const publishedLocales = new Set(published.map((item) => item.locale));
  for (const term of terms) {
    const locales = new Set<string>();
    for (const id of term.contentIds) {
      const locale = localeByContent.get(id);
      if (locale) locales.add(locale);
    }
    for (const locale of publishedLocales) {
      if (locales.has(locale)) paths.add(taxonomyPermalink(term, locale, permalinks, defaultLocale));
    }
  }
  const { getRuntimeHooks } = await import("../plugins/plugin-runtime.js");
  const hooks = getRuntimeHooks();
  let pathList = [...paths];
  if (hooks.has("seo.sitemapPaths")) {
    pathList = await hooks.applyFilter("seo.sitemapPaths", pathList, { siteId });
  }

  const privateRules = await accountPageExclusions(siteId);
  pathList = pathList.filter(p => !isExcludedPath(p, privateRules));
  return pathList.map((p) => (origin ? `${origin}${p}` : p));
}
