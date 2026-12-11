// SPDX-License-Identifier: MIT
import { randomUUID } from "node:crypto";
import type { RedirectInput } from "../../navigation/redirects.js";
import { contentToBlocks, decodeText, pageSections, type JfBlock, type MapContext } from "./blocks-map.js";
import {
  absoluteUploadUrl,
  findUploadUrls,
  mediaFilenameForKey,
  rewriteUploadUrls,
  uploadKey,
  uploadPath,
} from "./media-urls.js";
import type { UploadsArchive } from "./uploads-archive.js";
import { parseWxr, type WxrExport, type WxrItem } from "./wxr-parse.js";
import type { SiteExport, SiteMenuItem } from "./site-export.js";
import { colorResolver, designFromSite, fontFaceCss, type SiteDesign } from "./site-design.js";

/**
 * The WordPress import, from a parsed export to entries, media, terms and
 * redirects. Every write goes through an `ImportStore`, so the same flow runs
 * as a dry run (nothing written) and can be tested without a database.
 */

export interface WordPressImportOptions {
  /** Report what would happen without writing anything or downloading files. */
  dryRun: boolean;
  /** Publish entries that are published in WordPress. Off: every entry is a draft. */
  keepStatus: boolean;
  /** Download images and files into the media library and point content at them. */
  importMedia: boolean;
  /** Redirect old WordPress URLs (`/2024/01/post/`, `/?p=12`) to the new published entries. */
  createRedirects: boolean;
  /**
   * The WordPress post id of the page to make the site's home page. The
   * export does not say which page was the front page, so the admin picks one
   * from the preview's `homeCandidates`. Empty or absent: the home page stays.
   */
  homePage?: string;
  /** False when the site's plan has no Design: menus are then counted but not created. */
  importMenus?: boolean;
  /**
   * With a Justflows Export plugin package: apply its design (customizer
   * values, fonts, header, footer, logo, favicon, site title and tagline).
   */
  importDesign?: boolean;
  /** False when the site's plan has no Design: `importDesign` is then refused with a warning. */
  designAllowed?: boolean;
}

export const DEFAULT_IMPORT_OPTIONS: WordPressImportOptions = {
  dryRun: false,
  keepStatus: false,
  importMedia: true,
  createRedirects: false,
};

/** An entry an earlier import created, found by its WordPress GUID. */
export interface ImportedEntry {
  id: string;
  type: string;
  status: string;
}

export interface NewEntry {
  type: "post" | "page";
  title: string;
  slug: string;
  excerpt: string;
  blocks: { version: 1; blocks: JfBlock[] };
  fields: Record<string, unknown>;
  authorId: string | null;
  /** ISO date from WordPress; the entry's publish date. */
  publishedAt: string;
}

/** One menu link: to an imported entry (`contentId`) or to a URL. */
export interface ImportMenuItem {
  label: string;
  /** `page` or `post` for an entry, `custom` for a URL. */
  type: string;
  contentId?: string;
  url?: string;
  target?: "_blank";
  children: ImportMenuItem[];
}

/** Menu limits the site enforces (`MENU_HARD_MAX_DEPTH`, `MENU_HARD_MAX_ITEMS_PER_LEVEL`). */
const MENU_MAX_DEPTH = 4;
const MENU_MAX_PER_LEVEL = 40;

/** The post list a blog page shows (`BLOG_POST_LIST_BLOCK_TYPE` in content/blog-public.ts). */
const BLOG_POST_LIST_BLOCK = "justflows.blog.postList";

/**
 * Point theme-file URLs at their media library copies. The same file may be
 * linked over http or https, so both are replaced.
 */
export function rewriteThemeUrls(html: string, byUrl: ReadonlyMap<string, string>): string {
  if (!byUrl.size || !html) return html;
  let out = html;
  for (const [url, next] of byUrl) {
    const other = url.startsWith("https://") ? `http://${url.slice(8)}` : url.startsWith("http://") ? `https://${url.slice(7)}` : null;
    /** Also the URL as JSON writes it inside block attributes: backslashes doubled, then slashes escaped. */
    const jsonEscaped = url.replace(/\\/g, "\\\\").replace(/\//g, "\\/");
    for (const variant of [url, other, jsonEscaped]) {
      if (variant && out.includes(variant)) out = out.split(variant).join(next);
    }
  }
  return out;
}

/**
 * Point links to the old site's pages at the same path on this site, so no
 * link sends visitors back to the WordPress host. Only `href` attributes
 * change; files under `/wp-content/` keep their old URL, because a file the
 * import could not bring still loads from there.
 */
export function rewriteSiteLinks(html: string, siteUrls: string[]): string {
  if (!html) return html;
  let out = html;
  for (const base of siteUrls) {
    let origin: URL;
    try {
      origin = new URL(base);
    } catch {
      continue;
    }
    if (origin.protocol !== "http:" && origin.protocol !== "https:") continue;
    const host = origin.host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const prefix = origin.pathname.replace(/\/$/, "");
    /** The host must end there: `old.example.com.evil.example` is another site. */
    const pattern = new RegExp(`(href=)(["'])(?:https?:)?//${host}((?:[/?#][^"'\\s]*)?)\\2`, "gi");
    out = out.replace(pattern, (match: string, attr: string, quote: string, rest: string) => {
      const inSite = prefix && (rest === prefix || /^[/?#]/.test(rest.slice(prefix.length))) && rest.startsWith(prefix);
      const path = inSite ? rest.slice(prefix.length) : rest;
      if (/^\/wp-content\//i.test(path)) return match;
      return `${attr}${quote}${path.startsWith("/") ? path : `/${path}`}${quote}`;
    });
  }
  return out;
}

/** Slugs WordPress sites commonly give their front page. */
const HOME_SLUG_RE = /(^|-)(home|homepage|front-page|frontpage|start|startpagina)(-|$)/;

/** A failure the importer reports for one item and then moves on. */
export class ImportItemError extends Error {
  constructor(
    message: string,
    /** Stop the whole import (a quota is full). */
    readonly fatal = false,
  ) {
    super(message);
  }
}

export interface ImportStore {
  importedEntries(): Promise<Map<string, ImportedEntry>>;
  userIdForEmail(email: string): Promise<string | null>;
  /** Term ids by slug. */
  terms(taxonomy: "category" | "tag"): Promise<Map<string, string>>;
  createTerm(taxonomy: "category" | "tag", term: { name: string; slug: string; description: string; parentId: string | null }): Promise<string>;
  /** Media already in the library, by file name. */
  existingMedia(filenames: string[]): Promise<Map<string, { id: string; url: string }>>;
  download(url: string): Promise<{ data: Buffer; mimeType: string }>;
  storeMedia(file: { filename: string; mimeType: string; data: Buffer }, meta: { alt: string; caption: string }): Promise<{ id: string; url: string }>;
  createEntry(entry: NewEntry): Promise<string>;
  publishEntry(id: string): Promise<void>;
  /** Slugs of the site's menus. */
  menuSlugs(): Promise<Set<string>>;
  /** Create a published menu. Items the menu rules refuse (such as unsafe links) are left out. */
  createMenu(menu: { slug: string; name: string; items: ImportMenuItem[] }): Promise<void>;
  /** The public path of a category or tag archive, or null when the term does not exist. */
  termPath(taxonomy: "category" | "tag", slug: string): Promise<string | null>;
  setHomePage(id: string): Promise<void>;
  setBlogPage(id: string): Promise<void>;
  /**
   * Merge customizer sections into the active theme's published design.
   * `fontCss` replaces the font rules an earlier import put in Additional CSS
   * (empty removes them).
   */
  saveThemeDesign(patch: Record<string, Record<string, string | number>>, fontCss: string): Promise<void>;
  saveSiteIdentity(identity: { title?: string; tagline?: string; faviconUrl?: string }): Promise<void>;
  /** Add (or replace) the imported header in the header library and make it the default. */
  saveDefaultHeader(header: { showLogo: boolean; showTitle: boolean; menuSlug: string | null; background: string }): Promise<void>;
  /** Publish the site footer. */
  saveFooter(blocks: JfBlock[]): Promise<void>;
  setTerms(id: string, type: string, terms: Record<string, string[]>): Promise<void>;
  /** Public paths of published entries, plus every path the site already serves. */
  paths(ids: string[]): Promise<{ byId: Map<string, string>; taken: Set<string> }>;
  saveRedirects(rules: RedirectInput[]): Promise<number>;
}

/**
 * Something the admin should check after an import. The admin shows the
 * message for `code` in its own language; `detail` carries server text such
 * as an entry title.
 */
export interface ImportWarning {
  code:
    | "passwordProtected"
    | "scheduled"
    | "pageParents"
    | "mediaOff"
    | "redirectsDraftsOnly"
    | "redirectsFailed"
    | "termsFailed"
    | "themeColors"
    | "menuItemsDropped"
    | "menusExisting"
    | "homePageMissing"
    | "homePageDraft"
    | "menusUnavailable"
    | "classicTheme"
    | "designUnavailable";
  count: number;
  detail?: string;
}

export interface WordPressImportReport {
  dryRun: boolean;
  statusMode: "draft" | "kept";
  found: { posts: number; pages: number; attachments: number; categories: number; tags: number; menus: number; skipped: number };
  created: { posts: number; pages: number; media: number; categories: number; tags: number; menus: number; redirects: number };
  published: number;
  /** Entries a previous import already created; left as they are. */
  alreadyImported: number;
  /** Files the import would download (dry run) or reused from the library. */
  media: {
    toImport: number;
    reused: number;
    /** Files taken (or, on a dry run, found) in the uploads .zip instead of downloaded. */
    fromArchive: number;
    failed: { url: string; error: string }[];
  };
  /** Block and shortcode names kept as HTML blocks. */
  unmapped: { name: string; count: number }[];
  /** Item types the import skips, such as navigation blocks, with how many of each. */
  skippedTypes: { type: string; count: number }[];
  /** Published pages the admin can make the home page; `suggested` marks one that looks like the old front page. */
  homeCandidates: { id: string; title: string; slug: string; suggested: boolean }[];
  /** Title of the page made (or, on a dry run, to be made) the home page. */
  homePage?: string;
  /** Title of the page made (or to be made) the blog page: WordPress's posts page, from a plugin package. */
  blogPage?: string;
  /** Set for a Justflows Export plugin package. */
  site?: { theme: string; blockTheme: boolean; uploads: boolean; themeAssets: number };
  /** The design changes made (or, on a dry run, to be made), when `importDesign` is on. */
  design?: DesignReport;
  warnings: ImportWarning[];
  errors: string[];
  /** Set when a full quota ended the import early. */
  stopped?: string;
  /** Set when the import was cancelled; what was created before that stays. */
  cancelled?: boolean;
}

export interface DesignReport {
  siteTitle: string | null;
  tagline: string | null;
  logo: boolean;
  favicon: boolean;
  colors: Record<string, string | number>;
  fonts: string[];
  fontFiles: number;
  header: boolean;
  footer: boolean;
  headerMenu: string | null;
  footerMenu: string | null;
}

const CONTENT_TYPES = new Set(["post", "page"]);
const SKIPPED_STATUSES = new Set(["trash", "auto-draft", "inherit"]);
const MEDIA_CONCURRENCY = 4;

function emptyReport(options: WordPressImportOptions): WordPressImportReport {
  return {
    dryRun: options.dryRun,
    statusMode: options.keepStatus ? "kept" : "draft",
    found: { posts: 0, pages: 0, attachments: 0, categories: 0, tags: 0, menus: 0, skipped: 0 },
    created: { posts: 0, pages: 0, media: 0, categories: 0, tags: 0, menus: 0, redirects: 0 },
    published: 0,
    alreadyImported: 0,
    media: { toImport: 0, reused: 0, fromArchive: 0, failed: [] },
    unmapped: [],
    skippedTypes: [],
    homeCandidates: [],
    warnings: [],
    errors: [],
  };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function bump(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

/** Most frequent first, then by name. */
function byCount(map: Map<string, number>): [string, number][] {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The slug WordPress gave an item, decoded; non-Latin slugs fall back to the title. */
function itemSlug(item: WxrItem): string {
  try {
    return decodeURIComponent(item.slug);
  } catch {
    return item.slug;
  }
}

/** Valid term slugs only; anything else lets the taxonomy derive one from the name. */
function termSlug(slug: string): string {
  let value = slug;
  try {
    value = decodeURIComponent(slug);
  } catch {
    /** Keep the raw slug. */
  }
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 200 ? value : "";
}

/** The path part of an old WordPress URL, for a redirect source. */
function oldPath(link: string): string | null {
  try {
    const url = new URL(link);
    if (url.search || url.hash) return null;
    return url.pathname && url.pathname !== "/" ? url.pathname : null;
  } catch {
    return null;
  }
}

async function inPool<T>(items: T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await run(items[next++]!);
  });
  await Promise.all(workers);
}

interface MediaSource {
  key: string;
  /** URLs to try, the original file first. */
  urls: string[];
  alt: string;
  caption: string;
}

/** Every upload the import needs: attachments plus files content links to directly. */
function collectMedia(wxr: WxrExport, entries: WxrItem[], attachments: WxrItem[]): MediaSource[] {
  const sources = new Map<string, MediaSource>();
  const add = (url: string, alt = "", caption = "") => {
    const key = uploadKey(url);
    const absolute = key ? absoluteUploadUrl(url, wxr.siteUrl || wxr.blogUrl) : null;
    if (!key || !absolute) return;
    const original = absolute.slice(0, absolute.toLowerCase().indexOf("/wp-content/uploads/") + "/wp-content/uploads/".length) + key.split("/").map(encodeURIComponent).join("/");
    const existing = sources.get(key);
    if (existing) {
      if (!existing.urls.includes(absolute)) existing.urls.push(absolute);
      if (!existing.alt && alt) existing.alt = alt;
      if (!existing.caption && caption) existing.caption = caption;
      return;
    }
    sources.set(key, { key, urls: [...new Set([original, absolute])], alt, caption });
  };
  for (const attachment of attachments) {
    add(attachment.attachmentUrl, attachment.meta["_wp_attachment_image_alt"] ?? "", decodeText(attachment.excerpt));
  }
  for (const entry of entries) {
    for (const url of findUploadUrls(entry.content)) add(url);
  }
  return [...sources.values()];
}

/** The steps of an import, in order, as the admin shows them. */
export type ImportPhase = "parsing" | "terms" | "media" | "entries" | "design" | "redirects";

/** A Justflows Export plugin package: `site.json` and the files it points at. */
export interface ImportPackage {
  site: SiteExport;
  has(path: string): boolean;
  read(path: string): Promise<{ data: Buffer; mimeType: string }>;
}

/** What the caller adds besides options and store: an uploads archive, and how a background job follows and stops the import. */
export interface ImportControl {
  /**
   * The old site's `wp-content/uploads` folder as a .zip. Files come from it
   * instead of being downloaded; a file it does not hold is reported as
   * missing, not downloaded, because the archive is there for when the old
   * site cannot be reached.
   */
  uploads?: UploadsArchive;
  /** A Justflows Export plugin package: menus, reading settings, theme files and design come from it. */
  package?: ImportPackage;
  /** Called as work advances: `done` of `total` items in `phase`. */
  progress?(phase: ImportPhase, done: number, total: number): void;
  /** Aborting stops the import between items; what was created stays. */
  signal?: AbortSignal;
}

/**
 * Run a WordPress import. Pass `parsed` to reuse an export already parsed by
 * the caller; otherwise `xml` is parsed here.
 */
export async function runWordPressImport(
  xml: Buffer | string,
  options: WordPressImportOptions,
  store: ImportStore,
  parsed?: WxrExport,
  control: ImportControl = {},
): Promise<WordPressImportReport> {
  const report = emptyReport(options);
  const archive = control.uploads;
  const progress = (phase: ImportPhase, done: number, total: number) => control.progress?.(phase, done, total);
  const cancelled = () => control.signal?.aborted === true;
  const wxr = parsed ?? parseWxr(xml);
  const skippedTypes = new Map<string, number>();
  const unmapped = new Map<string, number>();

  const attachments = wxr.items.filter((item) => item.postType === "attachment" && item.attachmentUrl);
  const entries: WxrItem[] = [];
  for (const item of wxr.items) {
    if (item.postType === "attachment" || item.postType === "nav_menu_item") continue;
    if (!CONTENT_TYPES.has(item.postType)) {
      bump(skippedTypes, item.postType || "unknown");
      continue;
    }
    if (SKIPPED_STATUSES.has(item.status)) {
      bump(skippedTypes, `${item.postType} (${item.status})`);
      continue;
    }
    entries.push(item);
  }
  report.found.posts = entries.filter((item) => item.postType === "post").length;
  report.found.pages = entries.filter((item) => item.postType === "page").length;
  report.found.attachments = attachments.length;
  report.found.skipped = [...skippedTypes.values()].reduce((sum, n) => sum + n, 0);
  report.skippedTypes = byCount(skippedTypes).map(([type, count]) => ({ type, count }));

  const pkg = control.package;
  const reading = pkg?.site.reading;
  const homePages = entries.filter((item) => item.postType === "page" && item.status === "publish" && !item.password);
  /** A package says which page was the front page; a plain export only has slugs to go by. */
  const frontPage = reading?.showOnFront === "page" && reading.frontPage ? homePages.find((item) => item.postId === reading.frontPage) : undefined;
  const suggestedHome = frontPage ?? (pkg ? undefined : homePages.find((item) => HOME_SLUG_RE.test(itemSlug(item).toLowerCase())));
  report.homeCandidates = homePages.slice(0, 500).map((item) => ({
    id: item.postId,
    title: decodeText(item.title) || itemSlug(item),
    slug: itemSlug(item),
    suggested: item === suggestedHome,
  }));

  /** Terms: declared at the top of the export, plus any used on posts but not declared. */
  const categories = new Map(wxr.categories.map((term) => [term.slug || term.name, { ...term }]));
  const tags = new Map(wxr.tags.map((term) => [term.slug || term.name, { ...term }]));
  for (const entry of entries) {
    for (const term of entry.terms) {
      const target = term.domain === "category" ? categories : term.domain === "post_tag" ? tags : null;
      const key = term.slug || term.name;
      if (target && key && !target.has(key)) target.set(key, { id: "", slug: term.slug, name: term.name, description: "", parentSlug: "" });
    }
  }
  report.found.categories = categories.size;
  report.found.tags = tags.size;

  if (pkg) {
    report.site = {
      theme: pkg.site.theme.name ?? "",
      blockTheme: pkg.site.theme.blockTheme === true,
      uploads: !!archive,
      themeAssets: 0,
    };
  }

  const already = await store.importedEntries();
  const pending = entries.filter((entry) => !already.has(entry.guid || `wp:${entry.postId}`));
  report.alreadyImported = entries.length - pending.length;

  /* ---------------------------------- media --------------------------------- */
  const mediaSources = options.importMedia ? collectMedia(wxr, pending, attachments) : [];
  const byKey = new Map<string, string>();
  const known = await store.existingMedia(mediaSources.map((source) => mediaFilenameForKey(source.key)));
  const toFetch: MediaSource[] = [];
  for (const source of mediaSources) {
    const found = known.get(mediaFilenameForKey(source.key));
    if (found) {
      byKey.set(source.key, found.url);
      report.media.reused++;
    } else {
      toFetch.push(source);
    }
  }
  report.media.toImport = toFetch.length;
  const NOT_IN_ARCHIVE = "Not in the uploads .zip";
  /** The first path below `uploads/`, of the source's URLs in order, that the archive holds. */
  const archivePath = (source: MediaSource) => {
    for (const url of source.urls) {
      const at = uploadPath(url);
      if (at && archive?.has(at)) return at;
    }
    return null;
  };
  if (archive && options.dryRun) {
    for (const source of toFetch) {
      if (archivePath(source)) report.media.fromArchive++;
      else report.media.failed.push({ url: source.urls[0]!, error: NOT_IN_ARCHIVE });
    }
  }

  /* ------------------------------ theme files ------------------------------ */
  /** Theme images the content and templates use, old URL → new media URL. */
  const assetUrls = new Map<string, string>();
  const assets = pkg && options.importMedia ? (pkg.site.files.themeAssets ?? []).filter((asset) => /^theme-assets\//.test(asset.path) && pkg.has(asset.path)) : [];
  const knownAssets = await store.existingMedia(assets.map((asset) => mediaFilenameForKey(asset.path)));
  const assetsToStore = assets.filter((asset) => {
    const found = knownAssets.get(mediaFilenameForKey(asset.path));
    if (found) assetUrls.set(asset.url, found.url);
    return !found;
  });
  if (report.site) report.site.themeAssets = assets.length;
  report.media.toImport += assetsToStore.length;
  report.media.reused += assets.length - assetsToStore.length;

  /* ---------------------------------- terms --------------------------------- */
  const termIds = { category: new Map<string, string>(), tag: new Map<string, string>() };
  if (!options.dryRun) progress("terms", 0, categories.size + tags.size);
  for (const [taxonomy, declared] of [["category", categories], ["tag", tags]] as const) {
    const existing = await store.terms(taxonomy);
    const pendingTerms = [...declared.values()];
    for (const term of pendingTerms) {
      const slug = termSlug(term.slug);
      const id = slug ? existing.get(slug) : undefined;
      if (id) termIds[taxonomy].set(term.slug || term.name, id);
    }
    if (options.dryRun) {
      const toCreate = pendingTerms.filter((term) => !termIds[taxonomy].has(term.slug || term.name)).length;
      if (taxonomy === "category") report.created.categories = toCreate;
      else report.created.tags = toCreate;
      continue;
    }
    /** Parents first, so a child can point at its parent's new id. */
    const remaining = pendingTerms.filter((term) => !termIds[taxonomy].has(term.slug || term.name));
    for (let pass = 0; remaining.length && pass < 20; pass++) {
      for (const term of [...remaining]) {
        const parentKey = taxonomy === "category" ? term.parentSlug : "";
        if (parentKey && categories.has(parentKey) && !termIds.category.has(parentKey) && pass < 19) continue;
        remaining.splice(remaining.indexOf(term), 1);
        try {
          const id = await store.createTerm(taxonomy, {
            name: decodeText(term.name) || term.slug,
            slug: termSlug(term.slug),
            description: decodeText(term.description),
            parentId: parentKey ? termIds.category.get(parentKey) ?? null : null,
          });
          termIds[taxonomy].set(term.slug || term.name, id);
          if (taxonomy === "category") report.created.categories++;
          else report.created.tags++;
        } catch (err) {
          report.errors.push(`${taxonomy === "category" ? "Category" : "Tag"} "${decodeText(term.name)}": ${message(err)}`);
        }
      }
    }
  }

  if (!options.dryRun) {
    let fetched = 0;
    /** A full media library refuses every later file too, so the rest is skipped. */
    let libraryFull = "";
    progress("media", 0, toFetch.length);
    for (const asset of assetsToStore) {
      if (cancelled()) break;
      try {
        const file = await pkg!.read(asset.path);
        const stored = await store.storeMedia({ filename: mediaFilenameForKey(asset.path), mimeType: file.mimeType, data: file.data }, { alt: "", caption: "" });
        assetUrls.set(asset.url, stored.url);
        report.created.media++;
      } catch (err) {
        report.media.failed.push({ url: asset.url, error: message(err) });
        if (err instanceof ImportItemError && err.fatal) {
          libraryFull = message(err);
          break;
        }
      }
    }
    await inPool(toFetch, MEDIA_CONCURRENCY, async (source) => {
      if (cancelled()) return;
      try {
        if (libraryFull) {
          report.media.failed.push({ url: source.urls[0]!, error: libraryFull });
          return;
        }
        if (archive) {
          const at = archivePath(source);
          if (!at) {
            report.media.failed.push({ url: source.urls[0]!, error: NOT_IN_ARCHIVE });
            return;
          }
          try {
            const file = await archive.read(at);
            const stored = await store.storeMedia(
              { filename: mediaFilenameForKey(source.key), mimeType: file.mimeType, data: file.data },
              { alt: source.alt, caption: source.caption },
            );
            byKey.set(source.key, stored.url);
            report.created.media++;
            report.media.fromArchive++;
          } catch (err) {
            if (err instanceof ImportItemError && err.fatal) libraryFull = message(err);
            report.media.failed.push({ url: source.urls[0]!, error: message(err) });
          }
          return;
        }
        let lastError = "";
        for (const url of source.urls) {
          try {
            const file = await store.download(url);
            const stored = await store.storeMedia(
              { filename: mediaFilenameForKey(source.key), mimeType: file.mimeType, data: file.data },
              { alt: source.alt, caption: source.caption },
            );
            byKey.set(source.key, stored.url);
            report.created.media++;
            return;
          } catch (err) {
            lastError = message(err);
            if (err instanceof ImportItemError && err.fatal) {
              libraryFull = lastError;
              break;
            }
          }
        }
        report.media.failed.push({ url: source.urls[source.urls.length - 1]!, error: lastError || "Download failed" });
      } finally {
        progress("media", ++fetched, toFetch.length);
      }
    });
  }

  const attachmentsById = new Map<string, { url: string; alt: string; caption: string }>();
  for (const attachment of attachments) {
    const key = uploadKey(attachment.attachmentUrl);
    attachmentsById.set(attachment.postId, {
      url: (key && byKey.get(key)) || attachment.attachmentUrl,
      alt: attachment.meta["_wp_attachment_image_alt"] ?? "",
      caption: decodeText(attachment.excerpt),
    });
  }
  const paletteColor = pkg ? colorResolver(pkg.site) : null;
  const ctx: MapContext = {
    attachment: (id) => attachmentsById.get(id),
    mediaUrl: (url) => {
      const key = uploadKey(url);
      return (key && byKey.get(key)) || assetUrls.get(url) || url;
    },
    ...(paletteColor ? { presetColor: (slug: string) => paletteColor(`var:preset|color|${slug}`) ?? undefined } : {}),
  };
  /** Content with upload and theme-file URLs pointing at the new media. */
  const siteUrls = [...new Set([wxr.siteUrl, wxr.blogUrl].filter(Boolean))];
  const rewrite = (html: string) => rewriteSiteLinks(rewriteThemeUrls(rewriteUploadUrls(html, byKey), assetUrls), siteUrls);
  const postsPageId = reading?.postsPage ?? null;

  /* --------------------------------- entries -------------------------------- */
  const authors = new Map(wxr.authors.map((author) => [author.login, author]));
  const authorIds = new Map<string, string | null>();
  const created = new Map<WxrItem, string>();
  let pagesWithParent = 0;
  let themeColors = 0;
  let protectedCount = 0;
  let scheduled = 0;

  if (!options.dryRun) progress("entries", 0, pending.length);
  let handled = 0;
  for (const entry of pending) {
    if (cancelled()) break;
    if (!options.dryRun && handled > 0) progress("entries", handled, pending.length);
    handled++;
    const type = entry.postType as "post" | "page";
    const mapped = contentToBlocks(rewrite(entry.content), ctx);
    /** WordPress fills its posts page with the post list and ignores the page's own content; Justflows needs the block. */
    if (type === "page" && postsPageId && entry.postId === postsPageId && !mapped.blocks.some((block) => block.type === BLOG_POST_LIST_BLOCK)) {
      mapped.blocks.push({ id: randomUUID(), type: BLOG_POST_LIST_BLOCK, version: 1, props: {} });
    }
    if (type === "page") mapped.blocks = pageSections(mapped.blocks, new Set([BLOG_POST_LIST_BLOCK]));
    for (const [name, n] of mapped.unmapped) bump(unmapped, name, n);
    themeColors += mapped.themeColors;
    if (entry.parentId && type === "page") pagesWithParent++;
    if (entry.password) protectedCount++;
    if (entry.status === "future") scheduled++;
    if (options.dryRun) {
      if (type === "post") report.created.posts++;
      else report.created.pages++;
      if (options.keepStatus && entry.status === "publish" && !entry.password) report.published++;
      continue;
    }

    let authorId: string | null = null;
    const author = authors.get(entry.creator);
    if (author?.email) {
      if (!authorIds.has(author.email)) authorIds.set(author.email, await store.userIdForEmail(author.email).catch(() => null));
      authorId = authorIds.get(author.email) ?? null;
    }
    const thumbnail = entry.meta["_thumbnail_id"] ? attachmentsById.get(entry.meta["_thumbnail_id"]) : undefined;
    const fields: Record<string, unknown> = {
      importedFrom: {
        source: "wordpress",
        guid: entry.guid || `wp:${entry.postId}`,
        id: entry.postId,
        link: entry.link,
        author: author?.displayName || entry.creator,
      },
    };
    if (thumbnail?.url) fields["seoImage"] = thumbnail.url;

    let id: string;
    try {
      id = await store.createEntry({
        type,
        title: decodeText(entry.title) || "Untitled",
        slug: itemSlug(entry),
        excerpt: decodeText(rewrite(entry.excerpt)),
        blocks: { version: 1, blocks: mapped.blocks },
        fields,
        authorId,
        publishedAt: entry.date,
      });
    } catch (err) {
      report.errors.push(`"${decodeText(entry.title) || entry.postId}": ${message(err)}`);
      if (err instanceof ImportItemError && err.fatal) {
        report.stopped = message(err);
        break;
      }
      continue;
    }
    created.set(entry, id);
    if (type === "post") report.created.posts++;
    else report.created.pages++;

    const assignments: Record<string, string[]> = {};
    for (const term of entry.terms) {
      const taxonomy = term.domain === "category" ? "category" : term.domain === "post_tag" ? "tag" : null;
      const termId = taxonomy ? termIds[taxonomy].get(term.slug || term.name) : undefined;
      if (taxonomy && termId) (assignments[taxonomy] ??= []).push(termId);
    }
    if (Object.keys(assignments).length) {
      await store.setTerms(id, type, assignments).catch((err: unknown) => {
        report.warnings.push({ code: "termsFailed", count: 1, detail: `${decodeText(entry.title)}: ${message(err)}` });
      });
    }

    if (options.keepStatus && entry.status === "publish" && !entry.password) {
      try {
        await store.publishEntry(id);
        report.published++;
      } catch (err) {
        report.errors.push(`Publishing "${decodeText(entry.title)}": ${message(err)}`);
      }
    }
  }

  if (protectedCount) report.warnings.push({ code: "passwordProtected", count: protectedCount });
  if (scheduled) report.warnings.push({ code: "scheduled", count: scheduled });
  if (pagesWithParent) report.warnings.push({ code: "pageParents", count: pagesWithParent });
  if (themeColors) report.warnings.push({ code: "themeColors", count: themeColors });
  if (!options.importMedia && (attachments.length || entries.some((entry) => findUploadUrls(entry.content).length))) {
    report.warnings.push({ code: "mediaOff", count: attachments.length });
  }

  if (!options.dryRun) progress("entries", handled, pending.length);
  if (cancelled()) {
    report.cancelled = true;
    report.unmapped = byCount(unmapped).map(([name, count]) => ({ name, count }));
    return report;
  }

  /** The Justflows id of an entry from this export, created now or by an earlier import. */
  const entryId = (entry: WxrItem) => created.get(entry) ?? already.get(entry.guid || `wp:${entry.postId}`)?.id;

  /* -------------------------------- home page ------------------------------- */
  if (options.homePage) {
    const home = homePages.find((item) => item.postId === options.homePage);
    const id = home && entryId(home);
    if (!home || (!options.dryRun && !id)) {
      report.warnings.push({ code: "homePageMissing", count: 1 });
    } else {
      report.homePage = decodeText(home.title) || itemSlug(home);
      if (!options.keepStatus && !already.get(home.guid || `wp:${home.postId}`)) report.warnings.push({ code: "homePageDraft", count: 1 });
      if (!options.dryRun && id) {
        try {
          await store.setHomePage(id);
        } catch (err) {
          report.errors.push(`Home page "${report.homePage}": ${message(err)}`);
          delete report.homePage;
        }
      }
    }
  }

  /** WordPress's posts page becomes the blog page, together with the front page it belongs with. */
  const postsPage = report.homePage && postsPageId ? entries.find((item) => item.postType === "page" && item.postId === postsPageId) : undefined;
  if (postsPage) {
    const id = entryId(postsPage);
    if (options.dryRun || id) report.blogPage = decodeText(postsPage.title) || itemSlug(postsPage);
    if (!options.dryRun && id) {
      try {
        await store.setBlogPage(id);
      } catch (err) {
        report.errors.push(`Blog page "${report.blogPage}": ${message(err)}`);
        delete report.blogPage;
      }
    }
  }

  /* ---------------------------------- menus --------------------------------- */
  const menuSources = pkg ? packageMenus(pkg.site.menus) : wxrMenus(wxr);
  const menus = await importMenus(menuSources, wxr, entries, entryId, options, store, report);

  /* --------------------------------- design --------------------------------- */
  if (pkg && options.importDesign) {
    if (options.designAllowed === false) {
      report.warnings.push({ code: "designUnavailable", count: 1 });
    } else if (!cancelled()) {
      await importDesign(pkg, menus, { ...ctx, menuSlug: (key) => menus.get(key)?.slug ?? null }, rewrite, unmapped, options, store, report, progress);
    }
  }

  /* -------------------------------- redirects ------------------------------- */

  if (options.createRedirects && !options.dryRun) {
    progress("redirects", 0, 1);
    const targets = new Map<string, WxrItem>();
    for (const entry of entries) {
      const id = entryId(entry);
      if (id) targets.set(id, entry);
    }
    const { byId, taken } = await store.paths([...targets.keys()]);
    const rules: RedirectInput[] = [];
    const sources = new Set<string>();
    for (const [id, entry] of targets) {
      const path = byId.get(id);
      if (!path) continue;
      const candidates = [oldPath(entry.link), entry.postId ? `/?p=${entry.postId}` : null];
      for (const source of candidates) {
        if (!source || source === path || taken.has(source) || sources.has(source)) continue;
        sources.add(source);
        rules.push({ source, kind: "exact", targetType: "content", target: id, status: 301, enabled: true });
      }
    }
    if (rules.length) {
      try {
        report.created.redirects = await store.saveRedirects(rules);
      } catch (err) {
        report.warnings.push({ code: "redirectsFailed", count: rules.length, detail: message(err) });
      }
    }
    const drafts = [...targets.keys()].filter((id) => !byId.has(id)).length;
    if (drafts) report.warnings.push({ code: "redirectsDraftsOnly", count: drafts });
  }

  report.unmapped = byCount(unmapped).map(([name, count]) => ({ name, count }));
  return report;
}

/** The site-relative path of a URL on the old WordPress site, or null for another site. */
function localPath(url: string, wxr: WxrExport): string | null {
  for (const base of [wxr.blogUrl, wxr.siteUrl]) {
    if (!base) continue;
    try {
      const from = new URL(base);
      const target = new URL(url, from);
      if (target.host !== from.host) continue;
      const path = target.pathname.startsWith(from.pathname.replace(/\/$/, "") + "/") || target.pathname === from.pathname
        ? target.pathname.slice(from.pathname.replace(/\/$/, "").length) || "/"
        : target.pathname;
      return path + target.search + target.hash;
    } catch {
      /** Not a URL; try the next base. */
    }
  }
  return null;
}

/** One menu item before it is matched to what this import created. */
interface SourceMenuItem {
  label: string;
  /** `post_type`, `taxonomy`, `custom`… */
  kind: string;
  objectId: string;
  url: string;
  target: string;
  children: SourceMenuItem[];
}

/** A menu from the export file or the package, keyed so navigation blocks can find it. */
interface SourceMenu {
  key: string;
  slug: string;
  name: string;
  items: SourceMenuItem[];
}

/**
 * Menus in the WXR export: `nav_menu_item` items grouped by their `nav_menu`
 * term, nested by their parent item. An item whose parent is missing (or
 * would make a loop) sits at the top level.
 */
export function wxrMenus(wxr: WxrExport): SourceMenu[] {
  const menus = new Map<string, { name: string; items: WxrItem[] }>();
  for (const item of wxr.items) {
    if (item.postType !== "nav_menu_item" || item.status !== "publish") continue;
    const term = item.terms.find((candidate) => candidate.domain === "nav_menu");
    if (!term) continue;
    const key = term.slug || term.name;
    const menu = menus.get(key) ?? { name: decodeText(term.name) || key, items: [] };
    menu.items.push(item);
    menus.set(key, menu);
  }
  return [...menus].map(([key, menu]) => {
    const sorted = [...menu.items].sort((a, b) => a.menuOrder - b.menuOrder);
    const nodes = new Map<string, SourceMenuItem>(
      sorted.map((item) => [
        item.postId,
        {
          label: decodeText(item.title),
          kind: item.meta["_menu_item_type"] ?? "custom",
          objectId: item.meta["_menu_item_object_id"] ?? "",
          url: (item.meta["_menu_item_url"] ?? "").trim(),
          target: item.meta["_menu_item_target"] ?? "",
          children: [],
        },
      ]),
    );
    const parentOf = new Map<string, string>();
    const roots: SourceMenuItem[] = [];
    for (const item of sorted) {
      const node = nodes.get(item.postId)!;
      const parent = item.meta["_menu_item_menu_item_parent"] ?? "0";
      let loop = false;
      for (let at = parent, steps = 0; at !== "0" && steps <= sorted.length; at = parentOf.get(at) ?? "0", steps++) {
        if (at === item.postId) {
          loop = true;
          break;
        }
      }
      const holder = parent !== "0" && !loop ? nodes.get(parent) : undefined;
      if (holder) {
        parentOf.set(item.postId, parent);
        holder.children.push(node);
      } else {
        roots.push(node);
      }
    }
    return { key, slug: key, name: menu.name, items: roots };
  });
}

/** Menus in a package's `site.json`, already nested. */
export function packageMenus(menus: SiteExport["menus"]): SourceMenu[] {
  const convert = (items: SiteMenuItem[]): SourceMenuItem[] =>
    items.map((item) => ({ label: decodeText(item.title), kind: item.type || "custom", objectId: item.objectId, url: item.url.trim(), target: item.target, children: convert(item.children) }));
  return menus.map((menu) => ({ key: menu.key, slug: menu.slug || menu.key, name: decodeText(menu.name) || menu.slug || menu.key, items: convert(menu.items) }));
}

/**
 * WordPress menus become Justflows menus. Links to imported entries point at
 * the entry, so they follow a later slug change; category and tag links point
 * at the archive; custom links to the old site become site-relative paths. A
 * menu whose slug the site already has is left alone, so a second import does
 * not duplicate it. Returns the Justflows menu for each menu key, created now
 * or already there, for header and footer navigation.
 */
async function importMenus(
  sources: SourceMenu[],
  wxr: WxrExport,
  entries: WxrItem[],
  entryId: (entry: WxrItem) => string | undefined,
  options: WordPressImportOptions,
  store: ImportStore,
  report: WordPressImportReport,
): Promise<Map<string, { slug: string; name: string }>> {
  const result = new Map<string, { slug: string; name: string }>();
  report.found.menus = sources.length;
  if (!sources.length) return result;
  if (options.importMenus === false) {
    report.warnings.push({ code: "menusUnavailable", count: sources.length });
    return result;
  }

  const byPostId = new Map(entries.map((entry) => [entry.postId, entry]));
  const byOldPath = new Map<string, WxrItem>();
  for (const entry of entries) {
    const path = oldPath(entry.link);
    if (path) byOldPath.set(path.replace(/\/$/, ""), entry);
  }
  const termsById = new Map<string, { taxonomy: "category" | "tag"; slug: string }>();
  for (const term of wxr.categories) if (term.id) termsById.set(term.id, { taxonomy: "category", slug: termSlug(term.slug) });
  for (const term of wxr.tags) if (term.id) termsById.set(term.id, { taxonomy: "tag", slug: termSlug(term.slug) });

  const existing = await store.menuSlugs();
  const taken: string[] = [];
  const usedNow = new Set<string>();
  let dropped = 0;

  /** One WordPress menu item as a Justflows link, or null when its target was not imported. */
  const resolve = async (item: SourceMenuItem): Promise<ImportMenuItem | null> => {
    const label = item.label;
    const target = item.target === "_blank" ? { target: "_blank" as const } : {};
    if (item.kind === "post_type") {
      const entry = byPostId.get(item.objectId);
      if (!entry) return null;
      const id = options.dryRun ? `dry:${entry.postId}` : entryId(entry);
      /** WordPress leaves the label empty when the menu shows the entry's own title. */
      return id ? { label: label || decodeText(entry.title) || itemSlug(entry), type: entry.postType, contentId: id, ...target, children: [] } : null;
    }
    if (item.kind === "taxonomy") {
      const term = termsById.get(item.objectId);
      const url = term?.slug ? (options.dryRun ? `/${term.slug}` : await store.termPath(term.taxonomy, term.slug)) : null;
      return url ? { label: label || term!.slug, type: "custom", url, ...target, children: [] } : null;
    }
    const raw = item.url;
    if (!raw) return null;
    /** A placeholder or same-page anchor link stays a placeholder: the old page's anchors mean nothing here. */
    if (raw.startsWith("#")) return { label: label || "#", type: "custom", url: "#", ...target, children: [] };
    const path = localPath(raw, wxr);
    const entry = path ? byOldPath.get(path.replace(/[?#].*$/, "").replace(/\/$/, "")) : undefined;
    const id = entry ? (options.dryRun ? `dry:${entry.postId}` : entryId(entry)) : undefined;
    if (entry && id) return { label: label || decodeText(entry.title), type: entry.postType, contentId: id, ...target, children: [] };
    const url = path ?? raw;
    return { label: label || url, type: "custom", url, ...target, children: [] };
  };

  /** Resolve a level; a link whose target was not imported hands its children to the level above. */
  const build = async (items: SourceMenuItem[]): Promise<ImportMenuItem[]> => {
    const out: ImportMenuItem[] = [];
    for (const item of items) {
      const link = await resolve(item);
      const children = await build(item.children);
      if (!link) {
        dropped++;
        out.push(...children);
        continue;
      }
      link.children = children;
      out.push(link);
    }
    return out;
  };

  /** Keep within the site's menu limits; what does not fit is reported as dropped. */
  const trim = (level: ImportMenuItem[], depth: number): ImportMenuItem[] => {
    const kept = level.slice(0, MENU_MAX_PER_LEVEL);
    dropped += level.slice(MENU_MAX_PER_LEVEL).reduce((sum, link) => sum + 1 + countLinks(link.children), 0);
    for (const link of kept) {
      if (depth >= MENU_MAX_DEPTH) {
        dropped += countLinks(link.children);
        link.children = [];
      } else {
        link.children = trim(link.children, depth + 1);
      }
    }
    return kept;
  };

  for (const menu of sources) {
    let slug = termSlug(menu.slug) || termSlug(menu.key) || "imported-menu";
    /** Two menus of one export with the same slug: the second gets a suffix. */
    for (let n = 2; usedNow.has(slug) && n < 100; n++) slug = `${termSlug(menu.slug) || "imported-menu"}-${n}`;
    usedNow.add(slug);
    if (existing.has(slug)) {
      taken.push(menu.name);
      result.set(menu.key, { slug, name: menu.name });
      continue;
    }
    const items = trim(await build(menu.items), 1);
    if (!items.length) continue;
    if (options.dryRun) {
      report.created.menus++;
      result.set(menu.key, { slug, name: menu.name });
      continue;
    }
    try {
      await store.createMenu({ slug, name: menu.name, items });
      existing.add(slug);
      report.created.menus++;
      result.set(menu.key, { slug, name: menu.name });
    } catch (err) {
      report.errors.push(`Menu "${menu.name}": ${message(err)}`);
    }
  }
  if (dropped) report.warnings.push({ code: "menuItemsDropped", count: dropped });
  if (taken.length) report.warnings.push({ code: "menusExisting", count: taken.length, detail: taken.join(", ") });
  return result;
}

/**
 * Apply a package's design: customizer values, fonts, logo, favicon, site
 * title and tagline, the header and the footer. A dry run only fills
 * `report.design`. Each part that fails is reported on its own; the rest
 * still goes through.
 */
async function importDesign(
  pkg: ImportPackage,
  menus: Map<string, { slug: string; name: string }>,
  ctx: MapContext,
  rewrite: (html: string) => string,
  unmapped: Map<string, number>,
  options: WordPressImportOptions,
  store: ImportStore,
  report: WordPressImportReport,
  progress: (phase: ImportPhase, done: number, total: number) => void,
): Promise<void> {
  const site = pkg.site;
  const design: SiteDesign = designFromSite(site);
  const logoPath = site.site.logo && pkg.has(site.site.logo) ? site.site.logo : null;
  const faviconPath = site.site.favicon && pkg.has(site.site.favicon) ? site.site.favicon : null;
  const faces = design.fontFaces.filter((face) => pkg.has(face.path));
  const headerMenu = design.menus.header ? menus.get(design.menus.header) ?? null : null;
  const footerMenu = design.menus.footer ? menus.get(design.menus.footer) ?? null : null;
  const footerBlocks = design.footer ? contentToBlocks(rewrite(design.footer), ctx) : null;
  report.design = {
    siteTitle: site.site.title ? decodeText(site.site.title) : null,
    tagline: site.site.tagline ? decodeText(site.site.tagline) : null,
    logo: !!logoPath,
    favicon: !!faviconPath,
    colors: design.mods.colors,
    fonts: design.fonts,
    fontFiles: faces.length,
    header: !!design.header,
    footer: !!footerBlocks?.blocks.length,
    headerMenu: headerMenu?.name ?? null,
    footerMenu: footerMenu?.name ?? null,
  };
  if (design.classic) report.warnings.push({ code: "classicTheme", count: 1, detail: site.theme.name || undefined });
  if (options.dryRun) return;

  const steps = 4;
  let step = 0;
  progress("design", step, steps);
  /** Store one package file in the media library, or reuse the copy an earlier import made. */
  const media = async (path: string): Promise<string | null> => {
    const filename = mediaFilenameForKey(path);
    try {
      const known = (await store.existingMedia([filename])).get(filename);
      if (known) return known.url;
      const file = await pkg.read(path);
      const stored = await store.storeMedia({ filename, mimeType: file.mimeType, data: file.data }, { alt: "", caption: "" });
      report.created.media++;
      return stored.url;
    } catch (err) {
      report.media.failed.push({ url: path, error: message(err) });
      return null;
    }
  };
  const attempt = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      report.errors.push(`${what}: ${message(err)}`);
    } finally {
      progress("design", ++step, steps);
    }
  };

  const logoUrl = logoPath ? await media(logoPath) : null;
  const faviconUrl = faviconPath ? await media(faviconPath) : null;
  const installed: { family: string; weight: string; style: string; display: string; url: string }[] = [];
  for (const face of faces) {
    const url = await media(face.path);
    if (url) installed.push({ ...face, url });
  }

  await attempt("Design settings", async () => {
    const navigation: Record<string, string> = {};
    if (headerMenu) navigation["headerMenu"] = headerMenu.slug;
    if (footerMenu) navigation["footerMenu"] = footerMenu.slug;
    await store.saveThemeDesign(
      {
        ...design.mods,
        ...(logoUrl ? { identity: { logoUrl } } : {}),
        ...(Object.keys(navigation).length ? { navigation } : {}),
      },
      fontFaceCss(installed),
    );
  });
  await attempt("Site title and icon", async () => {
    const title = report.design?.siteTitle ?? undefined;
    const tagline = report.design?.tagline ?? undefined;
    if (!title && tagline === undefined && !faviconUrl) return;
    await store.saveSiteIdentity({ ...(title ? { title } : {}), ...(tagline !== undefined ? { tagline } : {}), ...(faviconUrl ? { faviconUrl } : {}) });
  });
  await attempt("Header", async () => {
    if (!design.header) return;
    await store.saveDefaultHeader({ showLogo: design.header.showLogo, showTitle: design.header.showTitle, menuSlug: headerMenu?.slug ?? null, background: design.header.background });
  });
  await attempt("Footer", async () => {
    if (!footerBlocks?.blocks.length) return;
    for (const [name, n] of footerBlocks.unmapped) bump(unmapped, name, n);
    await store.saveFooter(footerBlocks.blocks);
  });
  progress("design", steps, steps);
}

function countLinks(items: ImportMenuItem[]): number {
  return items.reduce((sum, item) => sum + 1 + countLinks(item.children), 0);
}
