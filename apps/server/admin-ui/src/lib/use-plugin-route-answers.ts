// SPDX-License-Identifier: MIT
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

/**
 * Ask plugins' own GET routes (sidebar badges, setup step status) with the
 * user's session, again on every page change. `read` turns an answer into
 * what the admin shows, or `null` to show nothing; a refused or failing
 * route gives no entry, so the plugin's checks decide what this user sees.
 */
export function usePluginRouteAnswers<T>(urls: readonly string[], read: (body: unknown) => T | null): Record<string, T> {
  const { pathname } = useLocation();
  const [answers, setAnswers] = useState<Record<string, T>>({});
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
          const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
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
  }, [key, pathname]);
  return answers;
}
