// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMPORT_OPTIONS,
  ImportItemError,
  rewriteSiteLinks,
  rewriteThemeUrls,
  runWordPressImport,
  type ImportPhase,
  type ImportMenuItem,
  type ImportStore,
  type NewEntry,
  type WordPressImportOptions,
} from "../../../src/lib/import/wordpress/importer.js";
import type { RedirectInput } from "../../../src/lib/navigation/redirects.js";
import type { UploadsArchive } from "../../../src/lib/import/wordpress/uploads-archive.js";
import type { JfBlock } from "../../../src/lib/import/wordpress/blocks-map.js";
import { parseSiteExport, type SiteExport } from "../../../src/lib/import/wordpress/site-export.js";

/** An uploads .zip holding these paths below `uploads/`. */
function fakeArchive(paths: string[]): UploadsArchive & { reads: string[] } {
  const reads: string[] = [];
  return {
    files: paths.length,
    reads,
    has: (path) => paths.includes(path),
    async read(path) {
      reads.push(path);
      return { data: Buffer.from(`zip:${path}`), mimeType: path.endsWith(".pdf") ? "application/pdf" : "image/jpeg" };
    },
    close() {},
  };
}

const fixture = readFileSync(new URL("../../fixtures/wordpress/sample-export.xml", import.meta.url));

/** An in-memory site: what the importer wrote, and what it downloaded. */
class FakeStore implements ImportStore {
  entries: (NewEntry & { id: string; status: string; terms: Record<string, string[]> })[] = [];
  terms_ = { category: new Map<string, { id: string; name: string; parentId: string | null }>(), tag: new Map<string, { id: string; name: string; parentId: string | null }>() };
  media = new Map<string, { id: string; url: string; alt: string; caption: string }>();
  downloads: string[] = [];
  redirects: RedirectInput[] = [];
  failDownloads = new Set<string>();
  /** A message to fail every media save with, as a full library does. */
  libraryFull = "";
  entryLimit = Infinity;
  users = new Map([["editor@example.com", "user-editor"]]);

  async importedEntries() {
    const found = new Map<string, { id: string; type: string; status: string }>();
    for (const entry of this.entries) {
      const from = entry.fields["importedFrom"] as { guid: string };
      found.set(from.guid, { id: entry.id, type: entry.type, status: entry.status });
    }
    return found;
  }
  async userIdForEmail(email: string) {
    return this.users.get(email.toLowerCase()) ?? null;
  }
  async terms(taxonomy: "category" | "tag") {
    return new Map([...this.terms_[taxonomy]].map(([slug, term]) => [slug, term.id]));
  }
  async createTerm(taxonomy: "category" | "tag", term: { name: string; slug: string; description: string; parentId: string | null }) {
    const id = `${taxonomy}-${term.slug || term.name}`;
    this.terms_[taxonomy].set(term.slug || term.name.toLowerCase(), { id, name: term.name, parentId: term.parentId });
    return id;
  }
  async existingMedia(filenames: string[]) {
    return new Map(filenames.filter((name) => this.media.has(name)).map((name) => [name, this.media.get(name)!]));
  }
  async download(url: string) {
    this.downloads.push(url);
    if ([...this.failDownloads].some((part) => url.includes(part))) throw new Error("HTTP 404");
    return { data: Buffer.from("bytes"), mimeType: url.endsWith(".pdf") ? "application/pdf" : "image/jpeg" };
  }
  async storeMedia(file: { filename: string; mimeType: string; data: Buffer }, meta: { alt: string; caption: string }) {
    if (this.libraryFull) throw new ImportItemError(this.libraryFull, true);
    const stored = { id: `media-${this.media.size + 1}`, url: `/uploads/site/${file.filename}`, ...meta };
    this.media.set(file.filename, stored);
    return stored;
  }
  async createEntry(entry: NewEntry) {
    if (this.entries.length >= this.entryLimit) throw new ImportItemError("Content quota reached", true);
    const id = `entry-${this.entries.length + 1}`;
    this.entries.push({ ...entry, id, status: "draft", terms: {} });
    return id;
  }
  async publishEntry(id: string) {
    this.entries.find((entry) => entry.id === id)!.status = "published";
  }
  async setTerms(id: string, _type: string, terms: Record<string, string[]>) {
    this.entries.find((entry) => entry.id === id)!.terms = terms;
  }
  async paths(ids: string[]) {
    const byId = new Map<string, string>();
    for (const entry of this.entries) {
      if (ids.includes(entry.id) && entry.status === "published") byId.set(entry.id, `/${entry.slug}/`);
    }
    return { byId, taken: new Set(["/", "/blog/", ...this.redirects.map((rule) => rule.source)]) };
  }
  async saveRedirects(rules: RedirectInput[]) {
    this.redirects.push(...rules);
    return rules.length;
  }
  menus = new Map<string, { name: string; items: ImportMenuItem[] }>([["primary", { name: "Primary", items: [] }]]);
  home: string | null = null;
  async menuSlugs() {
    return new Set(this.menus.keys());
  }
  async createMenu(menu: { slug: string; name: string; items: ImportMenuItem[] }) {
    this.menus.set(menu.slug, { name: menu.name, items: menu.items });
  }
  async termPath(taxonomy: "category" | "tag", slug: string) {
    return this.terms_[taxonomy].has(slug) ? `/${taxonomy}/${slug}/` : null;
  }
  async setHomePage(id: string) {
    this.home = id;
  }
  blog: string | null = null;
  async setBlogPage(id: string) {
    this.blog = id;
  }
  themeDesign: { patch: Record<string, Record<string, string | number>>; fontCss: string } | null = null;
  async saveThemeDesign(patch: Record<string, Record<string, string | number>>, fontCss: string) {
    this.themeDesign = { patch, fontCss };
  }
  identity: { title?: string; tagline?: string; faviconUrl?: string } | null = null;
  async saveSiteIdentity(identity: { title?: string; tagline?: string; faviconUrl?: string }) {
    this.identity = identity;
  }
  header: { showLogo: boolean; showTitle: boolean; menuSlug: string | null; background: string } | null = null;
  async saveDefaultHeader(header: { showLogo: boolean; showTitle: boolean; menuSlug: string | null; background: string }) {
    this.header = header;
  }
  footer: JfBlock[] | null = null;
  async saveFooter(blocks: JfBlock[]) {
    this.footer = blocks;
  }
}

function run(store: FakeStore, options: Partial<WordPressImportOptions> = {}) {
  return runWordPressImport(fixture, { ...DEFAULT_IMPORT_OPTIONS, ...options }, store);
}

/** The id the fake store gave the entry with this title. */
function idOf(store: FakeStore, title: string): string {
  return store.entries.find((entry) => entry.title === title)!.id;
}

describe("runWordPressImport menus", () => {
  it("builds the menu tree from nav_menu_item items, linking imported entries and term archives", async () => {
    const store = new FakeStore();
    const report = await run(store);
    expect(report.created.menus).toBe(1);
    const menu = store.menus.get("main-menu")!;
    expect(menu.name).toBe("Main menu");
    expect(menu.items).toEqual([
      { label: "Home", type: "custom", url: "/", children: [] },
      {
        label: "About",
        type: "page",
        contentId: idOf(store, "About"),
        children: [{ label: "News", type: "custom", url: "/category/news/", children: [] }],
      },
      /** Its parent pointed at a post the export does not hold, so it moves up a level. */
      { label: "Hello", type: "post", contentId: idOf(store, "Hello & welcome"), children: [] },
      { label: "Docs", type: "custom", url: "https://docs.example.org/start", target: "_blank", children: [] },
    ]);
    expect(report.warnings).toContainEqual({ code: "menuItemsDropped", count: 1 });
  });

  it("creates no menus when the plan has no Design, and says so", async () => {
    const store = new FakeStore();
    const report = await run(store, { importMenus: false });
    expect(report.found.menus).toBe(1);
    expect(report.created.menus).toBe(0);
    expect(store.menus.has("main-menu")).toBe(false);
    expect(report.warnings).toContainEqual({ code: "menusUnavailable", count: 1 });
  });

  it("counts menus on a dry run without creating them", async () => {
    const store = new FakeStore();
    const report = await run(store, { dryRun: true });
    expect(report.found.menus).toBe(1);
    expect(report.created.menus).toBe(1);
    expect(store.menus.has("main-menu")).toBe(false);
  });

  it("leaves a menu alone when the site already has its slug, so a second import does not duplicate it", async () => {
    const store = new FakeStore();
    await run(store);
    const first = store.menus.get("main-menu");
    const report = await run(store);
    expect(store.menus.get("main-menu")).toBe(first);
    expect(report.created.menus).toBe(0);
    expect(report.warnings).toContainEqual({ code: "menusExisting", count: 1, detail: "Main menu" });
  });
});

describe("runWordPressImport home page", () => {
  it("lists published pages as home page candidates", async () => {
    const report = await run(new FakeStore(), { dryRun: true });
    expect(report.homeCandidates).toEqual([{ id: "20", title: "About", slug: "about", suggested: false }]);
  });

  it("makes the chosen page the home page and warns that it is still a draft", async () => {
    const store = new FakeStore();
    const report = await run(store, { homePage: "20" });
    expect(store.home).toBe(idOf(store, "About"));
    expect(report.homePage).toBe("About");
    expect(report.warnings).toContainEqual({ code: "homePageDraft", count: 1 });
  });

  it("does not warn about a draft when published pages stay published", async () => {
    const store = new FakeStore();
    const report = await run(store, { homePage: "20", keepStatus: true });
    expect(store.home).toBe(idOf(store, "About"));
    expect(report.warnings.map((warning) => warning.code)).not.toContain("homePageDraft");
  });

  it("only names the home page on a dry run", async () => {
    const store = new FakeStore();
    const report = await run(store, { homePage: "20", dryRun: true });
    expect(report.homePage).toBe("About");
    expect(store.home).toBeNull();
  });

  it("refuses a post or an unknown id as the home page", async () => {
    for (const homePage of ["10", "999"]) {
      const store = new FakeStore();
      const report = await run(store, { homePage });
      expect(store.home).toBeNull();
      expect(report.homePage).toBeUndefined();
      expect(report.warnings).toContainEqual({ code: "homePageMissing", count: 1 });
    }
  });

  it("keeps the current home page when none is chosen", async () => {
    const store = new FakeStore();
    await run(store);
    expect(store.home).toBeNull();
  });
});

describe("runWordPressImport", () => {
  it("imports posts and pages as drafts by default", async () => {
    const store = new FakeStore();
    const report = await run(store);
    expect(report.statusMode).toBe("draft");
    expect(report.found).toEqual({ posts: 3, pages: 1, attachments: 1, categories: 2, tags: 2, menus: 1, skipped: 1 });
    expect(report.skippedTypes).toEqual([{ type: "revision", count: 1 }]);
    expect(report.created).toMatchObject({ posts: 3, pages: 1 });
    expect(report.published).toBe(0);
    expect(store.entries.every((entry) => entry.status === "draft")).toBe(true);
  });

  it("publishes what WordPress published only when asked, never password-protected entries", async () => {
    const store = new FakeStore();
    const report = await run(store, { keepStatus: true });
    expect(report.statusMode).toBe("kept");
    expect(Object.fromEntries(store.entries.map((entry) => [entry.title, entry.status]))).toEqual({
      "Hello & welcome": "published",
      About: "published",
      "Work in progress": "draft",
      "Members only": "draft",
    });
    expect(report.published).toBe(2);
    expect(report.warnings).toContainEqual({ code: "passwordProtected", count: 1 });
  });

  it("imports media once per original file and points content at the library", async () => {
    const store = new FakeStore();
    const report = await run(store);
    expect([...store.media.keys()].sort()).toEqual(["2024-01-guide.pdf", "2024-01-sunset.jpg"]);
    expect(store.media.get("2024-01-sunset.jpg")).toMatchObject({ alt: "Orange sunset", caption: "Sunset over the bay" });
    expect(store.downloads[0]).toBe("https://old.example.com/wp-content/uploads/2024/01/sunset.jpg");
    expect(report.created.media).toBe(2);
    const everything = JSON.stringify(store.entries.map((entry) => [entry.blocks, entry.fields, entry.excerpt]));
    expect(everything).not.toContain("old.example.com/wp-content/uploads");
    const post = store.entries.find((entry) => entry.title === "Hello & welcome")!;
    expect(post.fields["seoImage"]).toBe("/uploads/site/2024-01-sunset.jpg");
    const image = post.blocks.blocks.find((block) => block.type === "core.image")!;
    expect(image.props).toMatchObject({ src: "/uploads/site/2024-01-sunset.jpg", alt: "Orange sunset", caption: "The bay" });
  });

  it("tries the resized URL when the original is gone, and reports files it could not fetch", async () => {
    const store = new FakeStore();
    store.failDownloads.add("guide.pdf");
    store.failDownloads.add("uploads/2024/01/sunset.jpg");
    const report = await run(store);
    expect(store.downloads).toContain("https://old.example.com/wp-content/uploads/2024/01/sunset-1024x683.jpg");
    expect(store.media.has("2024-01-sunset.jpg")).toBe(true);
    expect(report.media.failed).toEqual([{ url: "https://old.example.com/wp-content/uploads/2024/01/guide.pdf", error: "HTTP 404" }]);
  });

  it("leaves media on the old site when media import is off", async () => {
    const store = new FakeStore();
    const report = await run(store, { importMedia: false });
    expect(store.downloads).toEqual([]);
    expect(JSON.stringify(store.entries)).toContain("old.example.com/wp-content/uploads");
    expect(report.warnings).toContainEqual({ code: "mediaOff", count: 1 });
  });

  it("creates categories with their hierarchy and tags, and assigns them", async () => {
    const store = new FakeStore();
    store.terms_.tag.set("launch", { id: "existing-launch", name: "Launch", parentId: null });
    const report = await run(store);
    expect(store.terms_.category.get("news")).toEqual({ id: "category-news", name: "News & Updates", parentId: null });
    expect(store.terms_.category.get("releases")).toEqual({ id: "category-releases", name: "Releases", parentId: "category-news" });
    expect(report.created).toMatchObject({ categories: 2, tags: 1 });
    const post = store.entries.find((entry) => entry.title === "Hello & welcome")!;
    expect(post.terms).toEqual({ category: ["category-releases"], tag: ["existing-launch", "tag-undeclared"] });
  });

  it("maps blocks, keeps WordPress dates and authors, and reports unmapped blocks", async () => {
    const store = new FakeStore();
    const report = await run(store);
    expect(report.unmapped).toEqual([
      { name: "acme/slider", count: 1 },
      { name: "core/latest-posts", count: 1 },
      { name: "shortcode:contact-form-7", count: 1 },
    ]);
    const post = store.entries.find((entry) => entry.title === "Hello & welcome")!;
    expect(post.blocks.blocks.map((block) => block.type)).toEqual(["core.heading", "core.paragraph", "core.image", "core.html"]);
    expect(post).toMatchObject({ slug: "hello-welcome", excerpt: "A short & sweet intro", authorId: "user-editor", publishedAt: "2024-01-02T09:30:00.000Z" });
    expect(post.fields["importedFrom"]).toEqual({
      source: "wordpress",
      guid: "https://old.example.com/?p=10",
      id: "10",
      link: "https://old.example.com/2024/01/hello-welcome/",
      author: "Eda Editor",
    });
    const about = store.entries.find((entry) => entry.title === "About")!;
    expect(about.authorId).toBeNull();
    /** A page's blocks sit in a section with a container, so they keep the theme's content width. */
    const [section] = about.blocks.blocks;
    expect(about.blocks.blocks).toHaveLength(1);
    expect(section).toMatchObject({ type: "core.section", children: [{ type: "core.container", props: { width: "default" } }] });
    expect(section!.children![0]!.children!.map((block) => block.type)).toEqual(["core.paragraph", "core.image", "core.html"]);
    expect(report.warnings).toContainEqual({ code: "pageParents", count: 1 });
  });

  it("does not create duplicates when the same export is imported again", async () => {
    const store = new FakeStore();
    await run(store);
    const downloads = store.downloads.length;
    const second = await run(store);
    expect(store.entries).toHaveLength(4);
    expect(second.alreadyImported).toBe(4);
    expect(second.created).toMatchObject({ posts: 0, pages: 0, media: 0, categories: 0, tags: 0 });
    expect(store.downloads).toHaveLength(downloads);
  });

  it("writes and downloads nothing on a dry run, but reports what it would do", async () => {
    const store = new FakeStore();
    const report = await run(store, { dryRun: true, keepStatus: true, createRedirects: true });
    expect(store.entries).toEqual([]);
    expect(store.downloads).toEqual([]);
    expect(store.terms_.category.size).toBe(0);
    expect(store.redirects).toEqual([]);
    expect(report).toMatchObject({
      dryRun: true,
      created: { posts: 3, pages: 1, media: 0, categories: 2, tags: 2, redirects: 0 },
      published: 2,
      media: { toImport: 2, reused: 0 },
    });
    expect(report.unmapped.length).toBe(3);
    expect(report.warnings).toEqual([
      { code: "passwordProtected", count: 1 },
      { code: "pageParents", count: 1 },
      { code: "menuItemsDropped", count: 1 },
    ]);
  });

  it("redirects old URLs to published entries only", async () => {
    const store = new FakeStore();
    const report = await run(store, { keepStatus: true, createRedirects: true });
    const post = store.entries.find((entry) => entry.title === "Hello & welcome")!;
    const about = store.entries.find((entry) => entry.title === "About")!;
    expect(store.redirects).toEqual([
      { source: "/2024/01/hello-welcome/", kind: "exact", targetType: "content", target: post.id, status: 301, enabled: true },
      { source: "/?p=10", kind: "exact", targetType: "content", target: post.id, status: 301, enabled: true },
      { source: "/company/about/", kind: "exact", targetType: "content", target: about.id, status: 301, enabled: true },
      { source: "/?p=20", kind: "exact", targetType: "content", target: about.id, status: 301, enabled: true },
    ]);
    expect(report.created.redirects).toBe(4);
    expect(report.warnings).toContainEqual({ code: "redirectsDraftsOnly", count: 2 });
  });

  it("adds redirects for entries published after an earlier import", async () => {
    const store = new FakeStore();
    await run(store);
    for (const entry of store.entries) if (entry.title === "About") entry.status = "published";
    const report = await run(store, { createRedirects: true });
    expect(report.created.redirects).toBe(2);
    expect(store.redirects.map((rule) => rule.source)).toEqual(["/company/about/", "/?p=20"]);
  });

  it("stops when a quota is full", async () => {
    const store = new FakeStore();
    store.entryLimit = 1;
    const report = await run(store);
    expect(store.entries).toHaveLength(1);
    expect(report.stopped).toBe("Content quota reached");
    expect(report.errors).toHaveLength(1);
  });

  it("reports progress through each phase", async () => {
    const store = new FakeStore();
    const seen: [ImportPhase, number, number][] = [];
    await runWordPressImport(fixture, { ...DEFAULT_IMPORT_OPTIONS, createRedirects: true }, store, undefined, {
      progress: (phase, done, total) => seen.push([phase, done, total]),
    });
    const phases = [...new Set(seen.map(([phase]) => phase))];
    expect(phases).toEqual(["terms", "media", "entries", "redirects"]);
    const media = seen.filter(([phase]) => phase === "media");
    expect(media.at(-1)).toEqual(["media", 2, 2]);
    const entries = seen.filter(([phase]) => phase === "entries");
    expect(entries.at(-1)![1]).toBe(entries.at(-1)![2]);
    expect(entries.map(([, done]) => done)).toEqual([...entries.map(([, done]) => done)].sort((a, b) => a - b));
  });

  it("stops between entries when cancelled and keeps what it created", async () => {
    const store = new FakeStore();
    const controller = new AbortController();
    const report = await runWordPressImport(fixture, DEFAULT_IMPORT_OPTIONS, store, undefined, {
      signal: controller.signal,
      progress: (phase, done) => {
        if (phase === "entries" && done === 1) controller.abort();
      },
    });
    expect(report.cancelled).toBe(true);
    expect(store.entries.length).toBeGreaterThan(0);
    expect(store.entries.length).toBeLessThan(4);
    expect(report.created.redirects).toBe(0);

    const again = await run(store);
    expect(again.cancelled).toBeUndefined();
    expect(again.alreadyImported).toBe(store.entries.length - again.created.posts - again.created.pages);
    expect(store.entries).toHaveLength(4);
  });

  it("downloads nothing more once the media library is full", async () => {
    const store = new FakeStore();
    store.libraryFull = "Storage quota reached";
    const report = await run(store);
    expect(report.created.media).toBe(0);
    expect(report.media.failed).toHaveLength(2);
    expect(report.media.failed.every((failure) => failure.error === "Storage quota reached")).toBe(true);
    expect(store.downloads.length).toBeLessThanOrEqual(4);
  });

  it("takes media from the uploads .zip and downloads nothing", async () => {
    const store = new FakeStore();
    const uploads = fakeArchive(["2024/01/sunset.jpg", "2024/01/guide.pdf"]);
    const report = await runWordPressImport(fixture, DEFAULT_IMPORT_OPTIONS, store, undefined, { uploads });
    expect(store.downloads).toEqual([]);
    expect(uploads.reads.sort()).toEqual(["2024/01/guide.pdf", "2024/01/sunset.jpg"]);
    expect([...store.media.keys()].sort()).toEqual(["2024-01-guide.pdf", "2024-01-sunset.jpg"]);
    expect(report.created.media).toBe(2);
    expect(report.media.fromArchive).toBe(2);
    expect(report.media.failed).toEqual([]);
  });

  it("uses a resized copy from the .zip when the original is missing, and reports files it does not hold", async () => {
    const store = new FakeStore();
    const uploads = fakeArchive(["2024/01/sunset-1024x683.jpg"]);
    const report = await runWordPressImport(fixture, DEFAULT_IMPORT_OPTIONS, store, undefined, { uploads });
    expect(store.downloads).toEqual([]);
    expect(uploads.reads).toEqual(["2024/01/sunset-1024x683.jpg"]);
    expect(store.media.has("2024-01-sunset.jpg")).toBe(true);
    expect(report.media.failed).toEqual([{ url: "https://old.example.com/wp-content/uploads/2024/01/guide.pdf", error: "Not in the uploads .zip" }]);
  });

  it("previews which files the .zip holds without reading them", async () => {
    const store = new FakeStore();
    const uploads = fakeArchive(["2024/01/sunset.jpg"]);
    const report = await runWordPressImport(fixture, { ...DEFAULT_IMPORT_OPTIONS, dryRun: true }, store, undefined, { uploads });
    expect(uploads.reads).toEqual([]);
    expect(store.media.size).toBe(0);
    expect(report.media).toMatchObject({ toImport: 2, fromArchive: 1, failed: [{ url: "https://old.example.com/wp-content/uploads/2024/01/guide.pdf", error: "Not in the uploads .zip" }] });
  });
});

const packageXml = readFileSync(new URL("../../fixtures/wordpress/site-export/block-theme.export.xml", import.meta.url));
const blockSite = parseSiteExport(readFileSync(new URL("../../fixtures/wordpress/site-export/block-theme.site.json", import.meta.url)));
const classicSite = parseSiteExport(readFileSync(new URL("../../fixtures/wordpress/site-export/classic-theme.site.json", import.meta.url)));

/** A Justflows Export package holding these files, with its site.json. */
function fakePackage(site: SiteExport, paths: string[] = ["site/logo.webp", "site/favicon.webp", "fonts/Manrope-VariableFont_wght.woff2", "theme-assets/twentytwentyfive/assets/images/book-image.webp"]) {
  const reads: string[] = [];
  return {
    site,
    reads,
    has: (path: string) => paths.includes(path),
    async read(path: string) {
      reads.push(path);
      return { data: Buffer.from(path), mimeType: path.endsWith(".woff2") ? "font/woff2" : "image/webp" };
    },
  };
}

function runPackage(store: FakeStore, site: SiteExport, options: Partial<WordPressImportOptions> = {}, pkg = fakePackage(site)) {
  return runWordPressImport(packageXml, { ...DEFAULT_IMPORT_OPTIONS, keepStatus: true, ...options }, store, undefined, { package: pkg });
}

describe("runWordPressImport with a Justflows Export package", () => {
  it("picks WordPress's front page and reports the package", async () => {
    const report = await runPackage(new FakeStore(), blockSite, { dryRun: true });
    expect(report.homeCandidates.filter((page) => page.suggested)).toEqual([expect.objectContaining({ id: "4", title: "Welcome home" })]);
    expect(report.site).toEqual({ theme: "Twenty Twenty-Five", blockTheme: true, uploads: false, themeAssets: 1 });
    expect(report.design).toBeUndefined();
  });

  it("makes the posts page the blog page with a post list, together with the home page", async () => {
    const store = new FakeStore();
    const report = await runPackage(store, blockSite, { homePage: "4" });
    expect(store.home).toBe(idOf(store, "Welcome home"));
    expect(store.blog).toBe(idOf(store, "Journal"));
    expect(report).toMatchObject({ homePage: "Welcome home", blogPage: "Journal" });
    const journal = store.entries.find((entry) => entry.title === "Journal")!;
    /** The post list gets a wide section of its own after the page's text. */
    expect(journal.blocks.blocks.at(-1)).toMatchObject({
      type: "core.section",
      children: [{ type: "core.container", props: { width: "wide" }, children: [{ type: "justflows.blog.postList", props: {} }] }],
    });
    expect(JSON.stringify(store.entries.find((entry) => entry.title === "About us")!.blocks)).not.toContain("justflows.blog.postList");
  });

  it("leaves the blog page alone when the home page stays", async () => {
    const store = new FakeStore();
    const report = await runPackage(store, blockSite);
    expect(store.blog).toBeNull();
    expect(report.blogPage).toBeUndefined();
  });

  it("creates the package's menus, navigation menus included, with links to imported entries", async () => {
    const store = new FakeStore();
    await runPackage(store, blockSite);
    const nav = store.menus.get("main-navigation")!;
    expect(nav.name).toBe("Main navigation");
    expect(nav.items.map((item) => item.label)).toEqual(["About", "Journal", "GitHub"]);
    expect(nav.items[0]).toMatchObject({ type: "page", contentId: idOf(store, "About us") });
    expect(nav.items[1]!.children).toEqual([expect.objectContaining({ label: "Stories", type: "custom", url: "/category/stories/" })]);
    expect(nav.items[2]).toMatchObject({ type: "custom", url: "https://github.com/example", target: "_blank" });
    expect(store.menus.get("footer-1")!.items[0]).toMatchObject({ label: "Blog", url: "#" });
  });

  it("puts theme images in the media library and points content at them", async () => {
    const store = new FakeStore();
    await runPackage(store, blockSite);
    const home = JSON.stringify(store.entries.find((entry) => entry.title === "Welcome home")!.blocks);
    expect(home).toContain("/uploads/site/theme-assets-twentytwentyfive-assets-images-book-image.webp");
    expect(home).not.toContain("wp-content/themes");
  });

  it("applies the design when asked: colours, fonts, logo, favicon, header, footer and menus", async () => {
    const store = new FakeStore();
    const report = await runPackage(store, blockSite, { importDesign: true });
    expect(store.themeDesign!.patch["colors"]).toMatchObject({ "--color-primary": "#d9480f", "--color-bg": "#fdf6ec" });
    expect(store.themeDesign!.patch["identity"]).toEqual({ logoUrl: "/uploads/site/site-logo.webp" });
    expect(store.themeDesign!.patch["navigation"]).toEqual({ headerMenu: "main-navigation", footerMenu: "footer-1" });
    expect(store.themeDesign!.fontCss).toContain('src: url("/uploads/site/fonts-Manrope-VariableFont_wght.woff2") format("woff2")');
    expect(store.identity).toEqual({ title: "Acme Studio", tagline: "Design that ships", faviconUrl: "/uploads/site/site-favicon.webp" });
    expect(store.header).toEqual({ showLogo: false, showTitle: true, menuSlug: "main-navigation", background: "" });
    const footer = JSON.stringify(store.footer);
    for (const type of ["core.site-logo", "core.site-title", "core.site-tagline"]) expect(footer).toContain(`"type":"${type}"`);
    expect(footer).toContain('"menuSlug":"footer-1"');
    expect(report.design).toMatchObject({ siteTitle: "Acme Studio", logo: true, favicon: true, fonts: ["Manrope"], fontFiles: 1, header: true, footer: true, headerMenu: "Main navigation", footerMenu: "Footer 1" });
    expect(report.warnings.map((warning) => warning.code)).not.toContain("classicTheme");
    expect(report.errors).toEqual([]);
  });

  it("lists the design changes on a dry run without writing or reading files", async () => {
    const store = new FakeStore();
    const pkg = fakePackage(blockSite);
    const report = await runPackage(store, blockSite, { importDesign: true, dryRun: true }, pkg);
    expect(report.design).toMatchObject({ siteTitle: "Acme Studio", header: true, footer: true, colors: { "--color-primary": "#d9480f" } });
    expect(pkg.reads).toEqual([]);
    expect(store.themeDesign).toBeNull();
    expect(store.header).toBeNull();
    expect(store.footer).toBeNull();
    expect(store.identity).toBeNull();
  });

  it("brings a classic theme's colours, logo and menu location, and warns that the layout must be rebuilt", async () => {
    const store = new FakeStore();
    const report = await runWordPressImport(fixture, { ...DEFAULT_IMPORT_OPTIONS, importDesign: true }, store, undefined, { package: fakePackage(classicSite, ["site/logo.webp"]) });
    expect(report.warnings).toContainEqual({ code: "classicTheme", count: 1, detail: "Twenty Twenty-One" });
    expect(store.themeDesign!.patch["colors"]).toMatchObject({ "--color-bg": "#f4efe6" });
    expect(store.themeDesign!.patch["identity"]).toEqual({ logoUrl: "/uploads/site/site-logo.webp" });
    expect(store.header).toBeNull();
    expect(store.footer).toBeNull();
  });

  it("does not apply the design without Design on the plan, and says so", async () => {
    const store = new FakeStore();
    const report = await runPackage(store, blockSite, { importDesign: true, designAllowed: false, importMenus: false });
    expect(report.warnings.map((warning) => warning.code)).toEqual(expect.arrayContaining(["designUnavailable", "menusUnavailable"]));
    expect(store.themeDesign).toBeNull();
    expect(report.design).toBeUndefined();
  });

  it("does not apply the design unless asked", async () => {
    const store = new FakeStore();
    await runPackage(store, blockSite);
    expect(store.themeDesign).toBeNull();
    expect(store.header).toBeNull();
  });

  it("reports a design step that fails and still does the others", async () => {
    const store = new FakeStore();
    store.saveDefaultHeader = async () => {
      throw new Error("Header library is full");
    };
    const report = await runPackage(store, blockSite, { importDesign: true });
    expect(report.errors).toEqual(["Header: Header library is full"]);
    expect(store.themeDesign).not.toBeNull();
    expect(store.footer).not.toBeNull();
  });
});

describe("rewriteSiteLinks", () => {
  it("points links to the old site at the same path here, and leaves files and other sites alone", () => {
    const html = [
      '<a href="https://old.example.com/about/">About</a>',
      "<a href='//old.example.com/?p=12#top'>Post</a>",
      '<a href="https://old.example.com">Home</a>',
      '<a href="https://old.example.com/wp-content/uploads/2024/01/guide.pdf">Guide</a>',
      '<a href="https://old.example.com.evil.example/x">Elsewhere</a>',
      '<img src="https://old.example.com/logo.png">',
    ].join("");
    expect(rewriteSiteLinks(html, ["https://old.example.com"])).toBe(
      [
        '<a href="/about/">About</a>',
        "<a href='/?p=12#top'>Post</a>",
        '<a href="/">Home</a>',
        '<a href="https://old.example.com/wp-content/uploads/2024/01/guide.pdf">Guide</a>',
        '<a href="https://old.example.com.evil.example/x">Elsewhere</a>',
        '<img src="https://old.example.com/logo.png">',
      ].join(""),
    );
  });

  it("drops the folder WordPress was installed in, but only as a whole path segment", () => {
    const html = '<a href="https://example.com/blog/hello/">A</a><a href="https://example.com/blogroll/">B</a>';
    expect(rewriteSiteLinks(html, ["https://example.com/blog"])).toBe('<a href="/hello/">A</a><a href="/blogroll/">B</a>');
  });
});

describe("rewriteThemeUrls", () => {
  it("replaces a theme file over http and https, and JSON-escaped", () => {
    const urls = new Map([["http://old.example.com/wp-content/themes/t/a.webp", "/uploads/s/a.webp"]]);
    const html = '<img src="https://old.example.com/wp-content/themes/t/a.webp"> {"url":"http:\\/\\/old.example.com\\/wp-content\\/themes\\/t\\/a.webp"}';
    expect(rewriteThemeUrls(html, urls)).toBe('<img src="/uploads/s/a.webp"> {"url":"/uploads/s/a.webp"}');
  });
});
