// SPDX-License-Identifier: MIT
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useT } from "../i18n/I18nProvider";
import { initialJson } from "../ssr-data";

/**
 * Ask plugins' own GET routes (sidebar badges, setup step status) with the
 * user's session, again on every page change, and the admin language as
 * `?locale=` (such as `nl`) so a plugin can answer in it. `read` turns an answer into
 * what the admin shows, or `null` to show nothing; a refused or failing
 * route gives no entry, so the plugin's checks decide what this user sees.
 * Answers the server render already asked (see `pluginRouteAnswerPaths` in
 * `src/lib/admin/admin-ssr.ts`) show on first paint.
 */
export function usePluginRouteAnswers<T>(urls: readonly string[], read: (body: unknown) => T | null): Record<string, T> {
  const { pathname } = useLocation();
  const { locale } = useT();
  const [answers, setAnswers] = useState<Record<string, T>>(() => prefetchedAnswers(urls, locale, read));
  /** The latest `read`; the URLs and the page decide when to ask again, not a new function each render. */
  const readRef = useRef(read);
  readRef.current = read;
  const key = [...new Set(urls)].sort().join("|");
  useEffect(() => {
    const list = key ? key.split("|") : [];
    if (list.length === 0) {
      setAnswers({});
      return;
    }
    const controller = new AbortController();
    void Promise.all(
      list.map(async (url) => {
        try {
          const res = await fetch(withLocale(url, locale), { signal: controller.signal, headers: { Accept: "application/json" } });
          return [url, res.ok ? readRef.current(await res.json()) : null] as const;
        } catch {
          return [url, null] as const;
        }
      }),
    ).then((pairs) => {
      if (controller.signal.aborted) return;
      const next: Record<string, T> = {};
      for (const [url, value] of pairs) if (value !== null) next[url] = value;
      setAnswers(next);
    });
    return () => controller.abort();
  }, [key, pathname, locale]);
  return answers;
}

/** The URL with the admin language added as `locale`, keeping any query it has. */
export function withLocale(url: string, locale: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}locale=${encodeURIComponent(locale)}`;
}

/** What the server render already asked for these URLs, read the way the admin shows it. */
export function prefetchedAnswers<T>(urls: readonly string[], locale: string, read: (body: unknown) => T | null): Record<string, T> {
  const answers: Record<string, T> = {};
  for (const url of new Set(urls)) {
    const body = initialJson<unknown>(withLocale(url, locale));
    const value = body === undefined ? null : read(body);
    if (value !== null) answers[url] = value;
  }
  return answers;
}
