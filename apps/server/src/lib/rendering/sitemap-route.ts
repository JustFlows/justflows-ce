// SPDX-License-Identifier: MIT

/**
 * Path of one file of a sitemap index, `/sitemap-<name>.xml`: numbered
 * (`/sitemap-2.xml`) above 50,000 URLs, or named after a language or content
 * type (`/sitemap-nl.xml`, `/sitemap-post.xml`) when the sitemap is split.
 * Kept apart from sitemap.ts so route registration does not load the builder.
 */
export const SITEMAP_FILE_ROUTE = /^\/sitemap-([A-Za-z0-9][A-Za-z0-9_-]{0,80})\.xml$/;

/** Whether a path ends in `sitemap.xml` or one of its index files. */
export function isSitemapPath(path: string): boolean {
  return /\/sitemap(?:-[a-z0-9][a-z0-9_-]{0,80})?\.xml$/i.test(path);
}
