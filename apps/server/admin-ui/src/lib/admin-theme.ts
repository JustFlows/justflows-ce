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

/**
 * The scheme plugin admin frames are told about: always `"light"` or
 * `"dark"`. With "System" it is the scheme the OS resolves to, because a
 * frame told only "follow the system" stays light in the bridge's styles and
 * the browser then paints a white canvas behind it inside a dark admin.
 */
export function currentAdminTheme(): string {
  if (typeof document === "undefined") return "";
  const chosen = document.documentElement.dataset.jfTheme;
  if (chosen === "light" || chosen === "dark") return chosen;
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/**
 * Run `listener` whenever the user switches the admin theme, or the OS
 * switches between light and dark (what "System" follows). Returns the
 * unsubscribe.
 */
export function onAdminThemeChange(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  const media = typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null;
  media?.addEventListener("change", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    media?.removeEventListener("change", listener);
  };
}

/** Apply the choice to this page and remember it for a year. */
export function applyAdminTheme(theme: AdminTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.jfTheme;
  else root.dataset.jfTheme = theme;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    theme === "system"
      ? `${ADMIN_THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${ADMIN_THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
