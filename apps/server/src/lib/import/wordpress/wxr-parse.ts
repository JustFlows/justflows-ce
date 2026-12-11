// SPDX-License-Identifier: MIT
import { Parser } from "htmlparser2";

/**
 * Parser for WordPress eXtended RSS (WXR) exports, the `.xml` file that
 * WordPress writes from Tools → Export.
 *
 * The export is fed to htmlparser2 in XML mode in slices, so a large file is
 * never matched with regular expressions. htmlparser2 does not read DTDs or
 * expand custom entities, so an export cannot pull in outside files or blow
 * up through entity expansion.
 */

/** A category or tag declared at the top of the export. */
export interface WxrTerm {
  /** `wp:term_id`, which menu items use to point at the term. Empty when missing. */
  id: string;
  slug: string;
  name: string;
  description: string;
  /** The parent's slug, for categories. Empty for top-level terms and tags. */
  parentSlug: string;
}

export interface WxrAuthor {
  login: string;
  email: string;
  displayName: string;
}

/** A term attached to one item (`<category domain="…" nicename="…">`). */
export interface WxrItemTerm {
  /** `category`, `post_tag`, or a custom taxonomy name. */
  domain: string;
  slug: string;
  name: string;
}

/** One `<item>`: a post, page, attachment, menu item, or another post type. */
export interface WxrItem {
  title: string;
  link: string;
  guid: string;
  postId: string;
  postType: string;
  /** WordPress status: `publish`, `draft`, `pending`, `private`, `future`, `inherit`, `trash`. */
  status: string;
  slug: string;
  content: string;
  excerpt: string;
  /** `wp:post_date_gmt` in ISO form, falling back to `pubDate`. Empty when neither parses. */
  date: string;
  creator: string;
  parentId: string;
  menuOrder: number;
  /** Attachments only: the original file URL. */
  attachmentUrl: string;
  /** Non-empty when the item is password-protected in WordPress. */
  password: string;
  meta: Record<string, string>;
  terms: WxrItemTerm[];
}

export interface WxrExport {
  /** `wp:base_site_url`, the WordPress install address. */
  siteUrl: string;
  /** `wp:base_blog_url`, or the channel `<link>`. */
  blogUrl: string;
  /** `wp:wxr_version`; empty when the file has none. */
  version: string;
  authors: WxrAuthor[];
  categories: WxrTerm[];
  tags: WxrTerm[];
  items: WxrItem[];
}

export class WxrParseError extends Error {}

/** Bytes handed to the parser per write. */
const SLICE_BYTES = 1024 * 1024;

/** Upper bound on items, so a hostile file cannot grow the result without limit. */
export const MAX_WXR_ITEMS = 50_000;

function emptyItem(): WxrItem {
  return {
    title: "",
    link: "",
    guid: "",
    postId: "",
    postType: "",
    status: "",
    slug: "",
    content: "",
    excerpt: "",
    date: "",
    creator: "",
    parentId: "",
    menuOrder: 0,
    attachmentUrl: "",
    password: "",
    meta: {},
    terms: [],
  };
}

/** `2024-03-01 10:00:00` in GMT, or an RFC 822 `pubDate`, to ISO 8601. Empty when unparseable. */
export function wxrDate(gmt: string, pubDate: string): string {
  const fromGmt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(gmt) && !gmt.startsWith("0000")
    ? new Date(`${gmt.replace(" ", "T")}Z`)
    : null;
  if (fromGmt && !Number.isNaN(fromGmt.getTime())) return fromGmt.toISOString();
  const fromPub = pubDate ? new Date(pubDate) : null;
  if (fromPub && !Number.isNaN(fromPub.getTime())) return fromPub.toISOString();
  return "";
}

/**
 * Parse a WXR export. Throws `WxrParseError` when the file is not a
 * WordPress export or holds more than `MAX_WXR_ITEMS` items.
 */
export function parseWxr(input: Buffer | string): WxrExport {
  const result: WxrExport = { siteUrl: "", blogUrl: "", version: "", authors: [], categories: [], tags: [], items: [] };
  let sawWpNamespace = false;
  let sawChannel = false;
  let tooMany = false;

  /** Open element names, outermost first. */
  const stack: string[] = [];
  /** Text collected for the innermost open element. */
  const text: string[] = [];

  let item: WxrItem | null = null;
  let itemDates = { gmt: "", pub: "" };
  let itemTerm: { domain: string; slug: string } | null = null;
  let meta: { key: string; value: string } | null = null;
  let author: WxrAuthor | null = null;
  let category: (WxrTerm & { kind: "category" | "tag" }) | null = null;
  /** Depth of `<wp:comment>` nesting; comment fields must not overwrite item fields. */
  let inComment = 0;

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        stack.push(name);
        text.length = 0;
        if (name === "rss" && Object.keys(attribs).some((key) => key === "xmlns:wp")) sawWpNamespace = true;
        if (name === "channel") sawChannel = true;
        if (name === "item") {
          if (result.items.length >= MAX_WXR_ITEMS) tooMany = true;
          item = emptyItem();
          itemDates = { gmt: "", pub: "" };
        } else if (name === "wp:comment") {
          inComment++;
        } else if (name === "wp:postmeta" && item && !inComment) {
          meta = { key: "", value: "" };
        } else if (name === "category" && item && !inComment) {
          itemTerm = { domain: attribs["domain"] ?? "", slug: attribs["nicename"] ?? "" };
        } else if (name === "wp:author" && !item) {
          author = { login: "", email: "", displayName: "" };
        } else if ((name === "wp:category" || name === "wp:tag") && !item) {
          category = { id: "", slug: "", name: "", description: "", parentSlug: "", kind: name === "wp:tag" ? "tag" : "category" };
        }
      },
      ontext(chunk) {
        text.push(chunk);
      },
      onclosetag(name) {
        const value = text.join("");
        text.length = 0;
        stack.pop();
        const parent = stack[stack.length - 1] ?? "";

        if (name === "wp:comment") {
          inComment = Math.max(0, inComment - 1);
          return;
        }
        if (inComment) return;

        if (item) {
          if (name === "item") {
            item.date = wxrDate(itemDates.gmt, itemDates.pub);
            if (!tooMany) result.items.push(item);
            item = null;
            return;
          }
          if (meta) {
            if (name === "wp:meta_key") meta.key = value.trim();
            else if (name === "wp:meta_value") meta.value = value;
            else if (name === "wp:postmeta") {
              if (meta.key) item.meta[meta.key] = meta.value;
              meta = null;
            }
            return;
          }
          if (name === "category" && itemTerm) {
            const termName = value.trim();
            if (itemTerm.domain && (itemTerm.slug || termName)) {
              item.terms.push({ domain: itemTerm.domain, slug: itemTerm.slug, name: termName });
            }
            itemTerm = null;
            return;
          }
          if (parent !== "item") return;
          switch (name) {
            case "title": item.title = value.trim(); break;
            case "link": item.link = value.trim(); break;
            case "guid": item.guid = value.trim(); break;
            case "pubDate": itemDates.pub = value.trim(); break;
            case "dc:creator": item.creator = value.trim(); break;
            case "content:encoded": item.content = value; break;
            case "excerpt:encoded": item.excerpt = value.trim(); break;
            case "wp:post_id": item.postId = value.trim(); break;
            case "wp:post_date_gmt": itemDates.gmt = value.trim(); break;
            case "wp:post_name": item.slug = value.trim(); break;
            case "wp:status": item.status = value.trim(); break;
            case "wp:post_parent": item.parentId = value.trim() === "0" ? "" : value.trim(); break;
            case "wp:menu_order": item.menuOrder = Number(value.trim()) || 0; break;
            case "wp:post_type": item.postType = value.trim(); break;
            case "wp:post_password": item.password = value.trim(); break;
            case "wp:attachment_url": item.attachmentUrl = value.trim(); break;
          }
          return;
        }

        if (author) {
          if (name === "wp:author_login") author.login = value.trim();
          else if (name === "wp:author_email") author.email = value.trim();
          else if (name === "wp:author_display_name") author.displayName = value.trim();
          else if (name === "wp:author") {
            if (author.login || author.email) result.authors.push(author);
            author = null;
          }
          return;
        }

        if (category) {
          if (name === "wp:term_id") category.id = value.trim();
          else if (name === "wp:category_nicename" || name === "wp:tag_slug") category.slug = value.trim();
          else if (name === "wp:cat_name" || name === "wp:tag_name") category.name = value.trim();
          else if (name === "wp:category_parent") category.parentSlug = value.trim();
          else if (name === "wp:category_description" || name === "wp:tag_description") category.description = value.trim();
          else if (name === "wp:category" || name === "wp:tag") {
            const { kind, ...term } = category;
            if (term.slug || term.name) (kind === "tag" ? result.tags : result.categories).push(term);
            category = null;
          }
          return;
        }

        if (parent === "channel") {
          if (name === "wp:base_site_url") result.siteUrl = value.trim();
          else if (name === "wp:base_blog_url") result.blogUrl = value.trim();
          else if (name === "wp:wxr_version") result.version = value.trim();
          else if (name === "link" && !result.blogUrl) result.blogUrl = value.trim();
        }
      },
    },
    { xmlMode: true, recognizeCDATA: true, decodeEntities: true },
  );

  const buffer = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  const decoder = new TextDecoder("utf-8");
  for (let offset = 0; offset < buffer.length; offset += SLICE_BYTES) {
    const end = Math.min(buffer.length, offset + SLICE_BYTES);
    parser.write(decoder.decode(buffer.subarray(offset, end), { stream: end < buffer.length }));
    if (tooMany) break;
  }
  parser.end();

  if (!sawChannel || (!sawWpNamespace && !result.version)) {
    throw new WxrParseError("File does not appear to be a WordPress WXR export");
  }
  if (tooMany) {
    throw new WxrParseError(`The export holds more than ${MAX_WXR_ITEMS} items. Export one post type at a time.`);
  }
  return result;
}
