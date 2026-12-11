// SPDX-License-Identifier: MIT

/**
 * Helpers for WordPress upload URLs.
 *
 * WordPress serves every file from `…/wp-content/uploads/<year>/<month>/<name>`
 * and adds resized copies next to the original as `<name>-300x200.<ext>`
 * (plus `-scaled` for large originals). Content links to any of those sizes.
 * The importer stores one media item per original and points every size at
 * it, so all URLs for the same original share one key.
 */

const UPLOADS_MARKER = "/wp-content/uploads/";

/**
 * Absolute (`https://…`), protocol-relative (`//…`) and root-relative
 * (`/wp-content/…`) upload URLs. Stops at quotes, whitespace, brackets and
 * commas, so each entry of a `srcset` matches on its own.
 */
const UPLOAD_URL_RE = /(?:(?:https?:)?\/\/[^\s"'<>()\\]+?)?\/wp-content\/uploads\/[^\s"'<>(),\\]+/gi;

/** The size suffix WordPress adds to resized copies and scaled originals. */
const SIZE_SUFFIX_RE = /(?:-\d{1,5}x\d{1,5}|-scaled|-rotated)+(?=\.[a-z0-9]{2,5}$)/i;

/**
 * The file's path below `wp-content/uploads/` (`2024/01/photo-300x200.jpg`),
 * decoded and without query or fragment. Returns null for URLs outside the
 * uploads folder.
 */
export function uploadPath(url: string): string | null {
  const at = url.toLowerCase().indexOf(UPLOADS_MARKER);
  if (at < 0) return null;
  let rest = url.slice(at + UPLOADS_MARKER.length).split(/[?#]/)[0] ?? "";
  try {
    rest = decodeURIComponent(rest);
  } catch {
    /** Keep the raw path when it holds a stray `%`. */
  }
  rest = rest.replace(/^\/+/, "");
  if (!rest || rest.includes("..") || !/\.[a-z0-9]{2,5}$/i.test(rest)) return null;
  return rest;
}

/**
 * The key shared by an original upload and all its resized copies: the path
 * below `wp-content/uploads/`, without query, fragment or size suffix.
 * Returns null for URLs outside the uploads folder.
 */
export function uploadKey(url: string): string | null {
  const path = uploadPath(url)?.replace(SIZE_SUFFIX_RE, "");
  return path && /\.[a-z0-9]{2,5}$/i.test(path) ? path : null;
}

/** Media types by file extension, for files whose type nobody declared. */
const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  woff2: "font/woff2",
  woff: "font/woff",
};

/** The media type a file name's extension stands for, or undefined. */
export function mimeTypeForPath(path: string): string | undefined {
  const extension = /\.([a-z0-9]{2,5})$/i.exec(path)?.[1]?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[extension];
}

/** Every distinct upload URL in a piece of HTML or text, in order of first appearance. */
export function findUploadUrls(html: string): string[] {
  const seen = new Set<string>();
  for (const match of html.matchAll(UPLOAD_URL_RE)) seen.add(match[0]);
  return [...seen];
}

/**
 * Replace upload URLs whose key is in `byKey` with the new media URL. URLs
 * without a known key are left as they are.
 */
export function rewriteUploadUrls(html: string, byKey: ReadonlyMap<string, string>): string {
  if (!byKey.size || !html) return html;
  return html.replace(UPLOAD_URL_RE, (url) => {
    const key = uploadKey(url);
    return (key && byKey.get(key)) || url;
  });
}

/** Rewrite one URL (an attribute value), or return it unchanged. */
export function rewriteUploadUrl(url: string, byKey: ReadonlyMap<string, string>): string {
  const key = uploadKey(url);
  return (key && byKey.get(key)) || url;
}

/**
 * The media library file name for an upload key: the year/month folders
 * become part of the name (`2024-03-photo.jpg`), so two uploads named
 * `photo.jpg` in different months stay distinct, and a re-import finds the
 * file it stored before.
 */
export function mediaFilenameForKey(key: string): string {
  const flat = key.replace(/\//g, "-").replace(/[^\w.-]+/g, "-").replace(/-{2,}/g, "-");
  return flat.slice(-120).replace(/^[-.]+/, "") || "upload";
}

/**
 * Turn a relative or protocol-relative upload URL into an absolute one, using
 * the export's site address. Returns null when no absolute http(s) URL can be
 * made.
 */
export function absoluteUploadUrl(url: string, siteUrl: string): string | null {
  try {
    const base = siteUrl ? new URL(siteUrl) : null;
    const absolute = url.startsWith("//") ? new URL(`${base?.protocol ?? "https:"}${url}`) : new URL(url, base ?? undefined);
    return absolute.protocol === "http:" || absolute.protocol === "https:" ? absolute.toString() : null;
  } catch {
    return null;
  }
}
