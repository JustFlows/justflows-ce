// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Requests go through the connect-time pinned agent in production; route them to the stubbed fetch. */
vi.mock("../../../src/lib/security/pinned-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/security/pinned-fetch.js")>()),
  pinnedFetch: (url: URL | string, init: RequestInit = {}) => fetch(url, init),
}));

const runs: { sql: string; params: unknown[] }[] = [];
vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async () => [],
    run: async (sql: string, params: unknown[]) => {
      runs.push({ sql, params });
    },
  }),
}));

const createContentEntry = vi.fn();
const publishRow = vi.fn();
vi.mock("../../../src/lib/content/content-write.js", () => ({
  createContentEntry: (...args: unknown[]) => createContentEntry(...args),
  publishRow: (...args: unknown[]) => publishRow(...args),
}));

const storeMediaUpload = vi.fn();
vi.mock("../../../src/lib/media/media-write.js", () => ({
  MEDIA_ALLOWED_TYPES: new Set(["image/jpeg", "image/png", "application/pdf"]),
  storeMediaUpload: (...args: unknown[]) => storeMediaUpload(...args),
  updateMediaMetadata: async () => ({ status: 200, body: {} }),
}));

const { createImportStore, downloadMimeType } = await import("../../../src/lib/import/wordpress/store.js");
const { ImportItemError } = await import("../../../src/lib/import/wordpress/importer.js");
const { OutboundUrlError } = await import("../../../src/lib/ai/safe-fetch.js");

const actor = { siteId: "site-1", userId: "user-1", role: "administrator" };

beforeEach(() => {
  runs.length = 0;
  createContentEntry.mockReset();
  publishRow.mockReset();
  storeMediaUpload.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("WordPress import store: downloads", () => {
  it("refuses loopback, private and metadata addresses before any request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const store = createImportStore(actor);
    for (const url of [
      "http://127.0.0.1/wp-content/uploads/a.jpg",
      "http://10.0.0.5/wp-content/uploads/a.jpg",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/wp-content/uploads/a.jpg",
      "http://localhost/wp-content/uploads/a.jpg",
    ]) {
      await expect(store.download(url), url).rejects.toBeInstanceOf(OutboundUrlError);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a redirect to a private address", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } })),
    );
    await expect(createImportStore(actor).download("http://93.184.216.34/wp-content/uploads/a.jpg")).rejects.toBeInstanceOf(OutboundUrlError);
  });

  it("returns the bytes and a usable type for a public file", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(Buffer.from("jpeg"), { status: 200, headers: { "content-type": "application/octet-stream" } })),
    );
    const file = await createImportStore(actor).download("http://93.184.216.34/wp-content/uploads/a.JPG");
    expect(file.data.toString()).toBe("jpeg");
    expect(file.mimeType).toBe("image/jpeg");
  });

  it("fails on an HTTP error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("gone", { status: 404 })));
    await expect(createImportStore(actor).download("http://93.184.216.34/wp-content/uploads/a.jpg")).rejects.toThrow("HTTP 404");
  });
});

describe("downloadMimeType", () => {
  it("keeps an allowed declared type and otherwise falls back to the extension", () => {
    expect(downloadMimeType("image/png; charset=binary", "https://x.test/a.jpg")).toBe("image/png");
    expect(downloadMimeType("application/octet-stream", "https://x.test/menu.pdf?v=2")).toBe("application/pdf");
    expect(downloadMimeType("text/html", "https://x.test/page")).toBe("text/html");
  });
});

describe("WordPress import store: writes", () => {
  it("creates entries through the shared content writer and keeps the WordPress date and author", async () => {
    createContentEntry.mockResolvedValue({ status: 201, body: { id: "c-1" } });
    const id = await createImportStore(actor).createEntry({
      type: "post",
      title: "Hello",
      slug: "hello",
      excerpt: "",
      blocks: { version: 1, blocks: [] },
      fields: { importedFrom: { source: "wordpress", guid: "g" } },
      authorId: "user-2",
      publishedAt: "2024-01-02T09:30:00.000Z",
    });
    expect(id).toBe("c-1");
    expect(createContentEntry.mock.calls[0]![0]).toMatchObject({ type: "post", title: "Hello", slug: "hello", fields: { importedFrom: { guid: "g" } } });
    expect(createContentEntry.mock.calls[0]![1]).toEqual(actor);
    expect(runs[0]!.sql).toContain("published_at = ?, author_id = ?");
    expect(runs[0]!.params).toEqual(["2024-01-02 09:30:00", "user-2", "c-1", "site-1"]);
  });

  it("turns a full quota into a fatal import error", async () => {
    createContentEntry.mockResolvedValue({ status: 409, body: { error: "Content limit reached", code: "quota_exceeded" } });
    const failure = await createImportStore(actor)
      .createEntry({ type: "page", title: "x", slug: "", excerpt: "", blocks: { version: 1, blocks: [] }, fields: {}, authorId: null, publishedAt: "" })
      .catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(ImportItemError);
    expect((failure as InstanceType<typeof ImportItemError>).fatal).toBe(true);
    expect((failure as Error).message).toBe("Content limit reached");
  });

  it("reports a refused media upload, and a full library as fatal", async () => {
    storeMediaUpload.mockResolvedValueOnce({ status: 415, body: { error: "File type not allowed: text/html" } });
    storeMediaUpload.mockResolvedValueOnce({ status: 413, body: { error: "The media library is full." } });
    const store = createImportStore(actor);
    const file = { filename: "a.jpg", mimeType: "image/jpeg", data: Buffer.from("x") };
    const refused = await store.storeMedia(file, { alt: "", caption: "" }).catch((err: unknown) => err);
    const full = await store.storeMedia(file, { alt: "", caption: "" }).catch((err: unknown) => err);
    expect((refused as InstanceType<typeof ImportItemError>).fatal).toBe(false);
    expect((full as InstanceType<typeof ImportItemError>).fatal).toBe(true);
  });
});
