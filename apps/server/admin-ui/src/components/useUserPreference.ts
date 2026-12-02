// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useRef, useState } from "react";
import { initialJson } from "../ssr-data";

type Preferences = { preferences?: Record<string, unknown> };

/**
 * One of the signed-in user's saved preferences (`/api/preferences/<key>`),
 * so a choice follows the account across browsers. `null` until the user has
 * saved one. `parse` turns stored JSON into the value or `null` when it does
 * not fit. Saving updates the screen at once; the write is best effort.
 */
export function useUserPreference<T>(key: string, parse: (raw: unknown) => T | null): [T | null, (value: T) => void] {
  const [value, setValue] = useState<T | null>(() => parse(initialJson<Preferences>("/api/preferences")?.preferences?.[key]));
  /** The latest `parse`, so callers may pass an inline function without refetching. */
  const parseRef = useRef(parse);
  parseRef.current = parse;

  useEffect(() => {
    let cancelled = false;
    fetch("/api/preferences", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<Preferences>) : null))
      .then((data) => {
        if (!cancelled && data) setValue(parseRef.current(data.preferences?.[key]));
      })
      .catch(() => {
        /** Offline or route unavailable: keep what we have. */
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const save = useCallback(
    (next: T) => {
      setValue(next);
      void fetch(`/api/preferences/${encodeURIComponent(key)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      }).catch(() => {
        /** Best effort: the change still applies for this visit. */
      });
    },
    [key],
  );

  return [value, save];
}
