// SPDX-License-Identifier: MIT

/** Google reads the first 500 KiB of robots.txt; stay well under it. */
export const ROBOTS_TXT_MAX_BYTES = 256 * 1024;

const BLOCK_ALL = "User-agent: *\nDisallow: /\n";

/**
 * The body of `/robots.txt`. A site that discourages search engines blocks
 * every crawler and plugins are not asked. Otherwise the host's rules (allow
 * all, plus the sitemap) go through `seo.robotsTxt`, so a plugin can add
 * sitemaps, `Disallow` lines or rules per crawler. A handler that fails or
 * returns something other than text leaves the host's rules in place.
 */
export async function buildRobotsTxt(input: { siteId: string | null; origin: string; discouraged: boolean }): Promise<string> {
  if (input.discouraged) return BLOCK_ALL;
  const seed = `User-agent: *\nAllow: /\n${input.origin ? `Sitemap: ${input.origin}/sitemap.xml\n` : ""}`;
  if (!input.siteId) return seed;
  const { getRuntimeHooks } = await import("../plugins/plugin-runtime.js");
  const hooks = getRuntimeHooks();
  if (!hooks.has("seo.robotsTxt")) return seed;
  const chosen = await hooks
    .applyFilter("seo.robotsTxt", seed, { siteId: input.siteId, origin: input.origin })
    .catch(() => seed);
  if (typeof chosen !== "string" || !chosen.trim()) return seed;
  /** Plain text only: no NUL or other control characters besides tabs and line breaks. */
  let body = chosen.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  if (Buffer.byteLength(body) > ROBOTS_TXT_MAX_BYTES) {
    body = Buffer.from(body).subarray(0, ROBOTS_TXT_MAX_BYTES).toString("utf8");
    body = body.slice(0, body.lastIndexOf("\n") + 1);
  }
  return body.endsWith("\n") ? body : `${body}\n`;
}
