// SPDX-License-Identifier: MIT
import { getSiteSetting } from "../settings/site-settings.js";
import { MARKETPLACE_ALLOW_BETA_SETTING } from "./marketplace-catalog.js";

/**
 * Whether beta Marketplace listings may be installed on `siteId`. Only the
 * installation root decides, for every site: another site reads the root's
 * setting (on the root's database) and its own stored value is ignored.
 * Anything that cannot be read counts as no.
 */
export async function installationAllowsBeta(siteId: string): Promise<boolean> {
  let rootId: string | null = null;
  try {
    rootId = await (await import("../tenancy/registry.js")).installationRootSiteId();
  } catch {
    /** No sites registry to ask (a fresh install): this site is the installation. */
  }
  if (!rootId || rootId === siteId) {
    return (await getSiteSetting<boolean>(siteId, MARKETPLACE_ALLOW_BETA_SETTING).catch(() => null)) === true;
  }
  const { runWithSiteDatabase } = await import("../tenancy/provision.js");
  return runWithSiteDatabase(rootId, async () => (await getSiteSetting<boolean>(rootId, MARKETPLACE_ALLOW_BETA_SETTING)) === true).catch(
    () => false,
  );
}
