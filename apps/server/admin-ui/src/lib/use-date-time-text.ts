import { useCallback, useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False while the server renders and while the browser hydrates that HTML,
 * true from the render right after (and on every render that is not
 * hydrating, such as opening a page inside the admin).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}

/** Same text on the server and in any browser: `2026-01-31 14:05 UTC`. */
export function formatUtcDateTime(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * Format a stored date for display. The server's time zone and language are
 * not the viewer's, so `toLocaleString()` in a server-rendered page gave text
 * the browser could not match while hydrating (React error #418). Until
 * hydration is done this returns the fixed UTC text the server also wrote;
 * after that, the viewer's own local date and time.
 */
export function useDateTimeText(): (value: string | null | undefined, locale?: string) => string {
  const hydrated = useHydrated();
  return useCallback(
    (value, locale) => {
      if (!value) return "—";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      return hydrated ? date.toLocaleString(locale) : formatUtcDateTime(date);
    },
    [hydrated],
  );
}
