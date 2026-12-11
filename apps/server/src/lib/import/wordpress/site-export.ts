// SPDX-License-Identifier: MIT
import { z } from "zod";

/**
 * `site.json` from the Justflows Export WordPress plugin (a separate,
 * GPL-licensed repository): what the WXR export leaves out, such as the
 * theme's styles, the header and footer, menu locations and reading settings.
 * See docs/IMPORT-WORDPRESS.md#package-format.
 *
 * Parsing is lenient about content (a missing or odd field becomes empty, so a
 * WordPress install with an unusual theme still imports) and strict about the
 * format: another `format`, or a `version` this importer does not know, is
 * refused.
 */

export const SITE_EXPORT_FORMAT = "justflows-wordpress-export";
export const SITE_EXPORT_VERSION = 1;
/** Largest `site.json` the importer reads. */
export const MAX_SITE_JSON_BYTES = 5 * 1024 * 1024;

const text = (max = 2000) => z.string().max(max).catch("");
const optionalText = (max = 2000) => z.string().max(max).nullable().catch(null);
/** A WordPress id: digits as a string, or null. Numbers are accepted too. */
const wpId = z
  .union([z.string(), z.number()])
  .transform((value) => String(value))
  .refine((value) => /^\d{1,20}$/.test(value))
  .nullable()
  .catch(null);
const list = <T extends z.ZodTypeAny>(item: T, max: number) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items
        .slice(0, max)
        .map((raw) => item.safeParse(raw))
        .filter((result) => result.success)
        .map((result) => result.data as z.infer<T>),
    );
const record = z.record(z.string(), z.unknown()).catch({});

const presetColor = z.object({ slug: text(200), name: text(200), color: text(500), origin: text(20) });
const presetSize = z.object({
  slug: text(200),
  name: text(200),
  size: text(200),
  origin: text(20),
  fluid: z.union([z.boolean(), z.object({ min: text(200), max: text(200) }).partial()]).catch(false),
});
const fontFace = z.object({
  fontFamily: text(200),
  fontWeight: z.union([z.string(), z.number()]).transform(String).catch("400"),
  fontStyle: text(40),
  fontDisplay: text(40),
  src: list(z.string().max(500), 10),
});
const fontFamily = z.object({
  slug: text(200),
  name: text(200),
  fontFamily: text(500),
  origin: text(20),
  fontFace: list(fontFace, 40),
});

export interface SiteMenuItem {
  title: string;
  /** `post_type`, `taxonomy`, `custom` (or `post_type_archive`). */
  type: string;
  /** `page`, `post`, `category`, `post_tag`, `custom`… */
  object: string;
  objectId: string;
  url: string;
  target: string;
  children: SiteMenuItem[];
}

/** Menus nest at most this deep in `site.json`; deeper items are dropped. */
const MAX_MENU_DEPTH = 10;

function menuItems(raw: unknown, depth = 1): SiteMenuItem[] {
  if (!Array.isArray(raw) || depth > MAX_MENU_DEPTH) return [];
  const out: SiteMenuItem[] = [];
  for (const candidate of raw.slice(0, 500)) {
    if (!candidate || typeof candidate !== "object") continue;
    const item = candidate as Record<string, unknown>;
    const str = (key: string, max = 2000) => (typeof item[key] === "string" ? (item[key] as string).slice(0, max) : typeof item[key] === "number" ? String(item[key]) : "");
    out.push({
      title: str("title", 500),
      type: str("type", 40),
      object: str("object", 100),
      objectId: str("objectId", 20),
      url: str("url"),
      target: str("target", 20),
      children: menuItems(item["children"], depth + 1),
    });
  }
  return out;
}

const menu = z.object({
  key: z.string().regex(/^[a-z0-9_-]{1,80}$/i),
  name: text(200),
  slug: text(200),
  source: text(20),
  locations: list(z.object({ slug: text(100), label: text(200) }), 20),
  items: z.unknown().transform((raw) => menuItems(raw)),
});

const SiteExportSchema = z.object({
  format: z.literal(SITE_EXPORT_FORMAT),
  version: z.number().int(),
  generator: z.object({ plugin: text(40), wordpress: text(40), createdAt: text(60) }).partial().catch({}),
  site: z
    .object({
      title: text(500),
      tagline: text(1000),
      language: text(40),
      url: text(),
      permalinkStructure: text(200),
      logo: optionalText(500),
      favicon: optionalText(500),
    })
    .partial()
    .catch({}),
  theme: z
    .object({ name: text(200), stylesheet: text(200), template: text(200), blockTheme: z.boolean().catch(false), urls: list(z.string().max(2000), 10) })
    .partial()
    .catch({}),
  reading: z
    .object({ showOnFront: text(20), frontPage: wpId, postsPage: wpId, postsPerPage: z.number().int().catch(10) })
    .partial()
    .catch({}),
  styles: z
    .object({
      palette: list(presetColor, 500),
      gradients: list(z.object({ slug: text(200), gradient: text(2000), origin: text(20) }), 500),
      fontFamilies: list(fontFamily, 100),
      fontSizes: list(presetSize, 100),
      spacingSizes: list(presetSize, 100),
      layout: z.object({ contentSize: optionalText(100), wideSize: optionalText(100) }).partial().catch({}),
      global: record,
    })
    .partial()
    .catch({}),
  templates: z
    .object({
      header: optionalText(500_000),
      footer: optionalText(500_000),
      frontPage: z.object({ slug: text(200), content: text(1_000_000) }).nullable().catch(null),
    })
    .partial()
    .nullable()
    .catch(null),
  classic: z
    .object({ themeMods: z.record(z.string(), z.unknown()).catch({}), customCss: text(200_000) })
    .partial()
    .nullable()
    .catch(null),
  menus: list(menu, 200),
  files: z
    .object({ themeAssets: list(z.object({ url: z.string().max(2000), path: z.string().max(500) }), 2000) })
    .partial()
    .catch({}),
});

export type SiteExport = z.infer<typeof SiteExportSchema>;
export type SiteMenu = SiteExport["menus"][number];
export type SitePresetSize = z.infer<typeof presetSize>;
export type SiteFontFamily = z.infer<typeof fontFamily>;

export class SiteExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SiteExportError";
  }
}

/** Parse and check `site.json`. Throws {@link SiteExportError} for anything the importer cannot use. */
export function parseSiteExport(raw: Buffer | string): SiteExport {
  const source = typeof raw === "string" ? raw : raw.toString("utf8");
  if (Buffer.byteLength(source) > MAX_SITE_JSON_BYTES) throw new SiteExportError("site.json is larger than 5 MB");
  let json: unknown;
  try {
    json = JSON.parse(source.replace(/^﻿/, ""));
  } catch {
    throw new SiteExportError("site.json is not valid JSON");
  }
  const head = json as { format?: unknown; version?: unknown } | null;
  if (!head || typeof head !== "object" || head.format !== SITE_EXPORT_FORMAT) {
    throw new SiteExportError("site.json is not from the Justflows Export plugin");
  }
  if (head.version !== SITE_EXPORT_VERSION) {
    throw new SiteExportError(`site.json version ${String(head.version)} is not supported; this importer reads version ${SITE_EXPORT_VERSION}`);
  }
  const parsed = SiteExportSchema.safeParse(json);
  if (!parsed.success) throw new SiteExportError("site.json could not be read");
  return parsed.data;
}
