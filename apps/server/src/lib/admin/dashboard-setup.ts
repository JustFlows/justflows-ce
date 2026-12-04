// SPDX-License-Identifier: MIT

import { getDb } from "../database/db.js";
import { secondFactorsOf } from "../auth/mfa-policy.js";
import { domainAccess, listSiteDomains } from "../domains/custom-domains.js";
import { getActiveTheme } from "../themes/themes-db.js";
import { defaultModsFromSchema, getSiteIdentity, getThemeMods, mergeMods } from "../themes/theme-customize.js";

/** One step of the Home setup checklist. The admin owns the wording; `href` opens the screen that finishes it. */
export interface SetupStep {
  id: "identity" | "theme" | "page" | "domain" | "mfa";
  done: boolean;
  href: string;
}

/**
 * What a new site still needs, for the administrator looking at Home. Reads
 * only what is already stored (a few bounded queries); each failed read counts
 * as "not done" rather than failing the whole list. The custom-domain step
 * appears only where this platform lets the site connect one.
 */
export async function loadSetupSteps(siteId: string, userId: string): Promise<SetupStep[]> {
  const theme = await getActiveTheme(siteId).catch(() => null);
  const themeId = theme?.theme_id ?? "justflows.default";
  const [mods, page, factors, domains] = await Promise.all([
    getThemeMods(themeId, false).catch(() => null),
    hasPublishedPage(siteId),
    secondFactorsOf(userId).catch(() => ({ totp: false, passkeys: 0 })),
    customDomainState(siteId),
  ]);
  const identity = await getSiteIdentity(mergeMods(defaultModsFromSchema(), mods ?? {})).catch(() => null);

  const steps: SetupStep[] = [
    { id: "identity", done: Boolean(identity?.logoUrl), href: "/admin/themes/customize" },
    { id: "theme", done: Boolean(mods && Object.keys(mods).length > 0), href: "/admin/themes" },
    { id: "page", done: page, href: "/admin/content/new?type=page" },
  ];
  if (domains.offered) steps.push({ id: "domain", done: domains.connected, href: "/admin/settings/domains" });
  steps.push({ id: "mfa", done: factors.totp || factors.passkeys > 0, href: "/admin/settings/account" });
  return steps;
}

async function hasPublishedPage(siteId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const rows = await db.query<{ id: string }>(
      "SELECT id FROM content WHERE site_id = ? AND type = 'page' AND status = 'published' LIMIT 1",
      [siteId],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

async function customDomainState(siteId: string): Promise<{ offered: boolean; connected: boolean }> {
  try {
    const access = await domainAccess(siteId);
    if (!access.available || !access.allowed) return { offered: false, connected: false };
    const domains = await listSiteDomains(siteId);
    return { offered: true, connected: domains.some((domain) => domain.kind === "custom" && domain.verified) };
  } catch {
    return { offered: false, connected: false };
  }
}
