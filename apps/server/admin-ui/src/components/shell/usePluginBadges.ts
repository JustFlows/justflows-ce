// SPDX-License-Identifier: MIT
import { usePluginRouteAnswers } from "../../lib/use-plugin-route-answers";

/** What a badge route answers. */
type BadgeBody = { count?: unknown; label?: unknown };

/** The text a badge shows: the plugin's short label, else the count; nothing at 0 or on a bad answer. */
export function badgeText(body: BadgeBody | null): string | null {
  const count = typeof body?.count === "number" && Number.isFinite(body.count) ? Math.floor(body.count) : 0;
  if (count <= 0) return null;
  const label = typeof body?.label === "string" ? body.label.trim() : "";
  return label && label.length <= 20 ? label : String(count);
}

/**
 * Badges for plugin rows in the sidebar ("3 new"), from each plugin's own
 * badge route (see `usePluginRouteAnswers`).
 */
export function usePluginBadges(urls: readonly string[]): Record<string, string> {
  return usePluginRouteAnswers(urls, (body) => badgeText(body as BadgeBody | null));
}
