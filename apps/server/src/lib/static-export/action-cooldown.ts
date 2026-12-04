// SPDX-License-Identifier: MIT

import { SiteSettingContentionError, updateSiteSettingAtomically } from "../settings/site-settings.js";

/**
 * One manual export action per website per ten minutes.
 *
 * Stored as a single `site_settings` row keyed by `(site_id, key)`, so a check
 * is one indexed read and, when the window has passed, one update. Nothing
 * lists websites, and a website that has never been exported has no row.
 * The compare-and-set keeps two app processes from both starting work.
 */
export const STATIC_EXPORT_ACTION_COOLDOWN_MS = 10 * 60 * 1000;

const ACTION_AT_KEY = "static_export_action_at";

export function staticExportCooldownMessage(retryAfterSeconds: number): string {
  return `Wait ${retryAfterSeconds} seconds before doing this again for this website.`;
}

/**
 * Claim the next manual action for this website, or report how long is left.
 * Call it only after the action is known to be allowed: a refusal must not
 * start the window.
 */
export async function reserveStaticExportAction(
  siteId: string,
  now = Date.now(),
): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  let retryAfterSeconds = 0;
  try {
    await updateSiteSettingAtomically<number | null>(siteId, ACTION_AT_KEY, (current) => {
      const at = typeof current === "number" && Number.isFinite(current) ? current : 0;
      const elapsed = now - at;
      if (at > 0 && elapsed >= 0 && elapsed < STATIC_EXPORT_ACTION_COOLDOWN_MS) {
        retryAfterSeconds = Math.max(1, Math.ceil((STATIC_EXPORT_ACTION_COOLDOWN_MS - elapsed) / 1000));
        return at;
      }
      retryAfterSeconds = 0;
      return now;
    });
  } catch (error) {
    if (error instanceof SiteSettingContentionError) return { ok: false, retryAfterSeconds: 1 };
    throw error;
  }
  if (retryAfterSeconds > 0) return { ok: false, retryAfterSeconds };
  return { ok: true };
}
