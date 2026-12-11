// SPDX-License-Identifier: MIT
import type { RedirectInput } from "../../navigation/redirects.js";
import { contentToBlocks, decodeText, type JfBlock, type MapContext } from "./blocks-map.js";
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
    | "menusUnavailable";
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
  warnings: ImportWarning[];
  errors: string[];
  /** Set when a full quota ended the import early. */
  stopped?: string;
  /** Set when the import was cancelled; what was created before that stays. */
  cancelled?: boolean;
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
export type ImportPhase = "parsing" | "terms" | "media" | "entries" | "redirects";

/** What the caller adds besides options and store: an uploads archive, and how a background job follows and stops the import. */
export interface ImportControl {
  /**
   * The old site's `wp-content/uploads` folder as a .zip. Files come from it
   * instead of being downloaded; a file it does not hold is reported as
   * missing, not downloaded, because the archive is there for when the old
   * site cannot be reached.
   */
  uploads?: UploadsArchive;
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

  const homePages = entries.filter((item) => item.postType === "page" && item.status === "publish" && !item.password);
  const suggestedHome = homePages.find((item) => HOME_SLUG_RE.test(itemSlug(item).toLowerCase()));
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
  const archive = control.uploads;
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
  const ctx: MapContext = {
    attachment: (id) => attachmentsById.get(id),
    mediaUrl: (url) => {
      const key = uploadKey(url);
      return (key && byKey.get(key)) || url;
    },
  };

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
    const mapped = contentToBlocks(rewriteUploadUrls(entry.content, byKey), ctx);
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
        excerpt: decodeText(rewriteUploadUrls(entry.excerpt, byKey)),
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

  /* ---------------------------------- menus --------------------------------- */
  await importMenus(wxr, entries, entryId, options, store, report);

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

/**
 * WordPress menus (`nav_menu_item` items grouped by their `nav_menu` term)
 * become Justflows menus. Links to imported entries point at the entry, so
 * they follow a later slug change; category and tag links point at the
 * archive; custom links to the old site become site-relative paths. A menu
 * whose slug the site already has is left alone, so a second import does not
 * duplicate it. Which theme location a menu filled is not in the export.
 */
async function importMenus(
  wxr: WxrExport,
  entries: WxrItem[],
  entryId: (entry: WxrItem) => string | undefined,
  options: WordPressImportOptions,
  store: ImportStore,
  report: WordPressImportReport,
): Promise<void> {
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
  report.found.menus = menus.size;
  if (!menus.size) return;
  if (options.importMenus === false) {
    report.warnings.push({ code: "menusUnavailable", count: menus.size });
    return;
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
  let dropped = 0;

  /** One WordPress menu item as a Justflows link, or null when its target was not imported. */
  const resolve = async (item: WxrItem): Promise<ImportMenuItem | null> => {
    const kind = item.meta["_menu_item_type"] ?? "custom";
    const label = decodeText(item.title);
    const target = item.meta["_menu_item_target"] === "_blank" ? { target: "_blank" as const } : {};
    if (kind === "post_type") {
      const entry = byPostId.get(item.meta["_menu_item_object_id"] ?? "");
      if (!entry) return null;
      const id = options.dryRun ? `dry:${entry.postId}` : entryId(entry);
      /** WordPress leaves the label empty when the menu shows the entry's own title. */
      return id ? { label: label || decodeText(entry.title) || itemSlug(entry), type: entry.postType, contentId: id, ...target, children: [] } : null;
    }
    if (kind === "taxonomy") {
      const term = termsById.get(item.meta["_menu_item_object_id"] ?? "");
      const url = term?.slug ? (options.dryRun ? `/${term.slug}` : await store.termPath(term.taxonomy, term.slug)) : null;
      return url ? { label: label || term!.slug, type: "custom", url, ...target, children: [] } : null;
    }
    const raw = (item.meta["_menu_item_url"] ?? "").trim();
    if (!raw) return null;
    const path = localPath(raw, wxr);
    const entry = path ? byOldPath.get(path.replace(/[?#].*$/, "").replace(/\/$/, "")) : undefined;
    const id = entry ? (options.dryRun ? `dry:${entry.postId}` : entryId(entry)) : undefined;
    if (entry && id) return { label: label || decodeText(entry.title), type: entry.postType, contentId: id, ...target, children: [] };
    const url = path ?? raw;
    return { label: label || url, type: "custom", url, ...target, children: [] };
  };

  for (const [key, menu] of menus) {
    const slug = termSlug(key) || "imported-menu";
    if (existing.has(slug)) {
      taken.push(menu.name);
      continue;
    }
    const sorted = [...menu.items].sort((a, b) => a.menuOrder - b.menuOrder);
    const resolved = new Map<string, ImportMenuItem | null>();
    for (const item of sorted) {
      const link = await resolve(item);
      if (!link) dropped++;
      resolved.set(item.postId, link);
    }
    const parentOf = new Map(sorted.map((item) => [item.postId, item.meta["_menu_item_menu_item_parent"] ?? "0"]));
    const roots: ImportMenuItem[] = [];
    for (const item of sorted) {
      const link = resolved.get(item.postId);
      if (!link) continue;
      /** A dropped parent hands its children to the nearest kept ancestor. */
      let parent = parentOf.get(item.postId) ?? "0";
      const seen = new Set<string>();
      while (parent !== "0" && resolved.has(parent) && !resolved.get(parent) && !seen.has(parent)) {
        seen.add(parent);
        parent = parentOf.get(parent) ?? "0";
      }
      const holder = parent !== "0" ? resolved.get(parent) : null;
      (holder ? holder.children : roots).push(link);
    }
    /** Keep within the site's menu limits; what does not fit is reported as dropped. */
    const trim = (level: ImportMenuItem[], depth: number): ImportMenuItem[] => {
      const kept = level.slice(0, MENU_MAX_PER_LEVEL);
      dropped += level.length - kept.length;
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
    const items = trim(roots, 1);
    if (!items.length) continue;
    if (options.dryRun) {
      report.created.menus++;
      continue;
    }
    try {
      await store.createMenu({ slug, name: menu.name, items });
      existing.add(slug);
      report.created.menus++;
    } catch (err) {
      report.errors.push(`Menu "${menu.name}": ${message(err)}`);
    }
  }
  if (dropped) report.warnings.push({ code: "menuItemsDropped", count: dropped });
  if (taken.length) report.warnings.push({ code: "menusExisting", count: taken.length, detail: taken.join(", ") });
}

function countLinks(items: ImportMenuItem[]): number {
  return items.reduce((sum, item) => sum + 1 + countLinks(item.children), 0);
}
