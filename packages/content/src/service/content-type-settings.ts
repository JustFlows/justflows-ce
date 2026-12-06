// SPDX-License-Identifier: MIT
import { z } from "zod";
import { contentTypePolicy } from "./content-types.js";
import { ContentVisibilityPolicySchema } from "./visibility.js";

/** Optional overrides preserve the behavior of existing installations. */
/** A block type as the catalog names it: core `heading`, or a plugin's `acme.shop/product`. */
const BlockTypeSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9._/-]{0,99}$/, "Invalid block type");

/** A pattern category slug, such as `sections` or `heroes`. */
const PatternCategorySchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Invalid pattern category");

export const ContentTypeSettingsSchema = z
  .object({
    pluralLabel: z.string().trim().max(255).default(""),
    quickAction: z.boolean().nullable().default(null),
    editor: z.enum(["auto", "blocks", "fields"]).default("auto"),
    revisions: z.boolean().default(true),
    preview: z.boolean().default(true),
    search: z.boolean().nullable().default(null),
    seo: z.boolean().default(true),
    /**
     * Whether search engines may index entries of this type. An entry may
     * override it with its own `indexing` field. `noindex` entries get a robots
     * `noindex` tag and stay out of the sitemap.
     */
    indexing: z.enum(["index", "noindex"]).default("index"),
    comments: z.enum(["inherit", "enabled", "disabled"]).default("inherit"),
    /** Who may view entries of this type unless an entry overrides it. Null keeps them public. */
    visibility: ContentVisibilityPolicySchema.nullable().default(null),
    /**
     * Block types editors may add to entries of this type, such as a recipe
     * that only takes text, images and a recipe card. Null allows every block.
     * Blocks an entry already has stay; only new ones are refused.
     */
    allowedBlocks: z.array(BlockTypeSlugSchema).max(200).nullable().default(null),
    /** Pattern categories the editor suggests for this type. Null offers every category. */
    patternCategories: z.array(PatternCategorySchema).max(40).nullable().default(null),
  })
  .strict();
export type ContentTypeSettings = z.infer<typeof ContentTypeSettingsSchema>;

/** Privacy-sensitive built-ins cannot be made discoverable by type settings. */
export function resolveContentTypeSettings(slug: string, raw?: unknown): ContentTypeSettings {
  /** Stored rows may carry retired keys; drop them instead of resetting every setting. */
  const parsed = ContentTypeSettingsSchema.strip().safeParse(raw ?? {});
  const settings = parsed.success ? parsed.data : ContentTypeSettingsSchema.parse({});
  if (!contentTypePolicy(slug).publiclyDiscoverable) {
    return { ...settings, search: false, seo: false, indexing: "noindex", comments: "disabled", visibility: null };
  }
  return settings;
}

/** An entry's own indexing choice, stored in `fields.indexing`; anything else follows its type. */
export type EntryIndexing = "index" | "noindex";

/**
 * Whether an entry is indexed: its own `fields.indexing` when set to `index`
 * or `noindex`, otherwise its type's `indexing` setting.
 */
export function resolveEntryIndexing(
  typeSettings: Pick<ContentTypeSettings, "indexing"> | null | undefined,
  fields: Record<string, unknown> | null | undefined,
): EntryIndexing {
  const own = fields?.["indexing"];
  if (own === "index" || own === "noindex") return own;
  return typeSettings?.indexing === "noindex" ? "noindex" : "index";
}
