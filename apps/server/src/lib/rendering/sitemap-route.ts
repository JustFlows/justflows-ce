// SPDX-License-Identifier: MIT

/**
 * Path of one numbered sitemap file, `/sitemap-<n>.xml`. Kept apart from
 * sitemap.ts so route registration does not load the sitemap builder.
 */
export const SITEMAP_FILE_ROUTE = /^\/sitemap-(\d{1,6})\.xml$/;

/** Whether a path ends in `sitemap.xml` or one of its numbered files. */
export function isSitemapPath(path: string): boolean {
  return /\/sitemap(?:-\d{1,6})?\.xml$/i.test(path);
}
