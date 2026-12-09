// SPDX-License-Identifier: MIT

/**
 * The admin's own light/dark choice, per browser. "system" follows the OS.
 * The server reads the same cookie and sets `data-jf-theme` on `<html>` while
 * rendering, so the page never flashes the wrong scheme before hydration.
 * Keep the name in sync with `ADMIN_THEME_COOKIE` in `src/lib/admin/admin-ssr.ts`.
 */
export const ADMIN_THEME_COOKIE = "jf_admin_theme";

export type AdminTheme = "system" | "light" | "dark";

export const ADMIN_THEMES: readonly AdminTheme[] = ["system", "light", "dark"];

export function parseAdminTheme(value: string | null | undefined): AdminTheme {
  return value === "light" || value === "dark" ? value : "system";
}

/** The saved choice, read from `document.cookie`. */
export function readAdminTheme(): AdminTheme {
  if (typeof document === "undefined") return "system";
  const match = document.cookie.split("; ").find((part) => part.startsWith(`${ADMIN_THEME_COOKIE}=`));
  return parseAdminTheme(match?.slice(ADMIN_THEME_COOKIE.length + 1));
}

const CHANGE_EVENT = "jf-admin-theme-change";

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The scheme the OS resolves to, which "System" follows. */
function systemTheme(): "light" | "dark" {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/**
 * The scheme plugin admin frames are told about: always `"light"` or
 * `"dark"`. With "System" it is the scheme the OS resolves to, because a
 * frame told only "follow the system" stays light in the bridge's styles and
 * the browser then paints a white canvas behind it inside a dark admin.
 */
export function currentAdminTheme(): string {
  if (typeof document === "undefined") return "";
  const shown = document.documentElement.dataset.jfTheme;
  if (shown === "light" || shown === "dark") return shown;
  return systemTheme();
}

/** Run `listener` whenever the admin's light/dark scheme changes. Returns the unsubscribe. */
export function onAdminThemeChange(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

/**
 * With "System", keep `data-jf-theme` on <html> at the scheme the OS resolves
 * to, and follow the OS when it switches. Plugin frames built with an older
 * `@justflows/admin-bridge` read this attribute from the admin to pick light
 * or dark; left unset, they stay light inside a dark admin. The cookie, not
 * the attribute, keeps the user's choice. Call once at start-up; returns the
 * unsubscribe.
 */
export function followSystemTheme(): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const media = window.matchMedia(DARK_QUERY);
  const sync = (notify: boolean) => {
    if (readAdminTheme() !== "system") return;
    document.documentElement.dataset.jfTheme = systemTheme();
    if (notify) window.dispatchEvent(new Event(CHANGE_EVENT));
  };
  sync(false);
  const onChange = () => sync(true);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** Apply the choice to this page and remember it for a year. */
export function applyAdminTheme(theme: AdminTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.jfTheme = theme === "system" ? systemTheme() : theme;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    theme === "system"
      ? `${ADMIN_THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${ADMIN_THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
