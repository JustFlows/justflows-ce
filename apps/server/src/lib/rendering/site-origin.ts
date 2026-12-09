// SPDX-License-Identifier: MIT

import { getTenantContext } from "../tenancy/context.js";

/** A site other than the root has no hostname to build its public URLs from. */
export class SiteHostnameMissingError extends Error {
  constructor(readonly siteId: string) {
    super(`Site ${siteId} has no hostname; its public URLs cannot be built`);
    this.name = "SiteHostnameMissingError";
  }
}

/**
 * Public origin of the site being served. APP_URL is the installation's own
 * address: only a single-site install (no site context) and the root site
 * fall back to it. Another site never does: a site without a usable host is
 * unreachable, so building a URL for it throws instead of naming the root's
 * domain in its sitemap, llms.txt or links.
 */
export function siteOrigin(): string {
  const context = getTenantContext();
  const host = context?.hostname?.trim().toLowerCase() ?? "";
  if (host && !host.includes("/") && !host.includes(" ")) {
    const secure = host !== "localhost" && !host.startsWith("127.0.0.1") && !host.endsWith(".localhost");
    const port = context?.devPort ? `:${context.devPort}` : "";
    return `${secure ? "https" : "http"}://${host}${port}`;
  }
  if (context && context.rootSite !== true) throw new SiteHostnameMissingError(context.siteId);
  return (process.env.APP_URL ?? "").replace(/\/$/, "");
}
