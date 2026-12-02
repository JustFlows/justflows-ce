// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

/**
 * How many comments wait for approval, for the dot beside Comments in the
 * sidebar. Asked only when the viewer may moderate (`enabled`), and again on
 * every page change, so approving them clears the dot as soon as you move on.
 * `0` while unknown or refused.
 */
export function usePendingComments(enabled: boolean): number {
  const { pathname } = useLocation();
  const [pending, setPending] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setPending(0);
      return;
    }
    const controller = new AbortController();
    fetch("/api/comments?status=pending&limit=1", { signal: controller.signal, headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<{ total?: number }>) : null))
      .then((body) => setPending(typeof body?.total === "number" ? body.total : 0))
      .catch(() => {});
    return () => controller.abort();
  }, [enabled, pathname]);
  return pending;
}
