// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  ContentTypeSettingsSchema,
  contentTypeNames,
  resolveContentTypeSettings,
  resolveEntryIndexing,
} from "../../src/service/content-type-settings.js";

describe("content type settings", () => {
  it("preserves existing behavior when no overrides are stored", () => {
    expect(resolveContentTypeSettings("post")).toMatchObject({
      editor: "auto",
      revisions: true,
      preview: true,
      seo: true,
      search: null,
      comments: "inherit",
      quickAction: null,
    });
  });
  it.each(["account", "auth"])(
    "keeps %s private even when settings request public features",
    (slug) => {
      expect(
        resolveContentTypeSettings(slug, { search: true, seo: true, comments: "enabled" }),
      ).toMatchObject({ search: false, seo: false, indexing: "noindex", comments: "disabled" });
    },
  );
  it("ignores retired keys in stored settings without losing the rest", () => {
    expect(
      resolveContentTypeSettings("post", { navigationGroup: "Shop", pluralLabel: "Articles" }),
    ).toMatchObject({ pluralLabel: "Articles" });
  });
  it("rejects invalid switches and limits label input", () => {
    expect(ContentTypeSettingsSchema.safeParse({ revisions: "false" }).success).toBe(false);
    expect(ContentTypeSettingsSchema.safeParse({ pluralLabel: "a".repeat(256) }).success).toBe(
      false,
    );
    expect(ContentTypeSettingsSchema.safeParse({ navigationGroup: "Shop" }).success).toBe(false);
    expect(ContentTypeSettingsSchema.safeParse({ editor: "unknown" }).success).toBe(false);
  });
  it("lets a type limit its blocks and pattern categories, allowing everything by default", () => {
    expect(ContentTypeSettingsSchema.parse({})).toMatchObject({ allowedBlocks: null, patternCategories: null });
    expect(
      ContentTypeSettingsSchema.parse({ allowedBlocks: ["paragraph", "image", "justflows.shop/product"], patternCategories: ["sections"] }),
    ).toMatchObject({ allowedBlocks: ["paragraph", "image", "justflows.shop/product"], patternCategories: ["sections"] });
    expect(ContentTypeSettingsSchema.safeParse({ allowedBlocks: ["<script>"] }).success).toBe(false);
    expect(ContentTypeSettingsSchema.safeParse({ patternCategories: ["Has Spaces"] }).success).toBe(false);
    expect(ContentTypeSettingsSchema.safeParse({ allowedBlocks: Array.from({ length: 201 }, (_, i) => `b${i}`) }).success).toBe(false);
  });
  it("indexes by default and lets an entry override its type", () => {
    expect(ContentTypeSettingsSchema.parse({}).indexing).toBe("index");
    expect(ContentTypeSettingsSchema.safeParse({ indexing: "maybe" }).success).toBe(false);
    const noindexType = resolveContentTypeSettings("post", { indexing: "noindex" });
    expect(resolveEntryIndexing(noindexType, {})).toBe("noindex");
    expect(resolveEntryIndexing(noindexType, { indexing: "index" })).toBe("index");
    expect(resolveEntryIndexing(resolveContentTypeSettings("post"), { indexing: "noindex" })).toBe("noindex");
    /** Anything other than the two choices follows the type. */
    expect(resolveEntryIndexing(noindexType, { indexing: "inherit" })).toBe("noindex");
    expect(resolveEntryIndexing(null, null)).toBe("index");
  });
});

describe("content type names per language", () => {
  it("stores names per site language and refuses bad codes or keys", () => {
    expect(resolveContentTypeSettings("artikel").localeLabels).toEqual({});
    const parsed = ContentTypeSettingsSchema.parse({ localeLabels: { en: { label: " Article ", pluralLabel: "Articles" }, "nl-NL": { label: "Artikel" } } });
    expect(parsed.localeLabels).toEqual({ en: { label: "Article", pluralLabel: "Articles" }, "nl-NL": { label: "Artikel", pluralLabel: "" } });
    expect(ContentTypeSettingsSchema.safeParse({ localeLabels: { "not a code": { label: "x" } } }).success).toBe(false);
    expect(ContentTypeSettingsSchema.safeParse({ localeLabels: { en: { label: "x", extra: 1 } } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`l${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`, { label: "x" }]));
    expect(ContentTypeSettingsSchema.safeParse({ localeLabels: many }).success).toBe(false);
  });

  it("uses that language's names, else the type's own", () => {
    const type = {
      label: "Artikel",
      settings: { pluralLabel: "Artikelen", localeLabels: { en: { label: "Article", pluralLabel: "Articles" }, de: { label: "Beitrag", pluralLabel: "" } } },
    };
    expect(contentTypeNames(type, "en")).toEqual({ label: "Article", pluralLabel: "Articles" });
    /** A language with only a singular name does not borrow another language's plural. */
    expect(contentTypeNames(type, "de")).toEqual({ label: "Beitrag", pluralLabel: "" });
    expect(contentTypeNames(type, "fr")).toEqual({ label: "Artikel", pluralLabel: "Artikelen" });
    expect(contentTypeNames(type)).toEqual({ label: "Artikel", pluralLabel: "Artikelen" });
  });
});
