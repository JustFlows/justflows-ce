// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { initialJson } from "../../ssr-data";

type CountsBody = { counts?: Record<string, number> };

/**
 * Entries per content type for the sidebar, as the server counts them for
 * this user (`GET /api/content/counts`). The server render ships the first
 * answer; after that the counts refresh on every page change, so adding or
 * trashing an entry shows up as soon as you move on. `null` until the first
 * answer, so a type with no entries reads 0 only once counts are known.
 */
export function useContentCounts(): Record<string, number> | null {
  const { pathname } = useLocation();
  const [counts, setCounts] = useState<Record<string, number> | null>(() => initialJson<CountsBody>("/api/content/counts")?.counts ?? null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/content/counts", { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<CountsBody>) : null))
      .then((body) => {
        if (body?.counts) setCounts(body.counts);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [pathname]);

  return counts;
}
