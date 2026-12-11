// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_IMPORT_OPTIONS,
  ImportItemError,
  runWordPressImport,
  type ImportPhase,
  type ImportStore,
  type NewEntry,
  type WordPressImportOptions,
} from "../../../src/lib/import/wordpress/importer.js";
import type { RedirectInput } from "../../../src/lib/navigation/redirects.js";
import type { UploadsArchive } from "../../../src/lib/import/wordpress/uploads-archive.js";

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
}

function run(store: FakeStore, options: Partial<WordPressImportOptions> = {}) {
  return runWordPressImport(fixture, { ...DEFAULT_IMPORT_OPTIONS, ...options }, store);
}

describe("runWordPressImport", () => {
  it("imports posts and pages as drafts by default", async () => {
    const store = new FakeStore();
    const report = await run(store);
    expect(report.statusMode).toBe("draft");
    expect(report.found).toEqual({ posts: 3, pages: 1, attachments: 1, categories: 2, tags: 2, skipped: 2 });
    expect(report.skippedTypes).toEqual([
      { type: "nav_menu_item", count: 1 },
      { type: "revision", count: 1 },
    ]);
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
    expect(about.blocks.blocks.map((block) => block.type)).toEqual(["core.paragraph", "core.image", "core.html"]);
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
