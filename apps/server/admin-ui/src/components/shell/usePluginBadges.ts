// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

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
 * Badges for plugin rows in the sidebar ("3 new"). Each URL is the plugin's
 * own GET route, called with the user's session on every page change, so the
 * plugin's checks decide what this user may count. A refused or failing
 * route shows no badge.
 */
export function usePluginBadges(urls: readonly string[]): Record<string, string> {
  const { pathname } = useLocation();
  const [badges, setBadges] = useState<Record<string, string>>({});
  const key = [...new Set(urls)].sort().join("|");
  useEffect(() => {
    const list = key ? key.split("|") : [];
    if (list.length === 0) {
      setBadges({});
      return;
    }
    const controller = new AbortController();
    void Promise.all(
      list.map(async (url) => {
        try {
          const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
          return [url, res.ok ? badgeText((await res.json()) as BadgeBody) : null] as const;
        } catch {
          return [url, null] as const;
        }
      }),
    ).then((answers) => {
      if (controller.signal.aborted) return;
      const next: Record<string, string> = {};
      for (const [url, text] of answers) if (text) next[url] = text;
      setBadges(next);
    });
    return () => controller.abort();
  }, [key, pathname]);
  return badges;
}
