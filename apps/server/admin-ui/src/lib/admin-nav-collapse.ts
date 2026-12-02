// SPDX-License-Identifier: MIT
import { useCallback, useSyncExternalStore } from "react";

/**
 * Menus that collapse to icons, each remembered per browser in its own cookie.
 * The server reads the same cookies and marks `<html>` while rendering, so the
 * page never flashes a wide menu first. Keep in sync with
 * `ADMIN_COLLAPSE_COOKIES` in `src/lib/admin/admin-ssr.ts`.
 */
export const COLLAPSIBLE = {
  /** The main admin sidebar: `data-jf-nav` on `<html>`. */
  nav: { cookie: "jf_admin_nav", attribute: "jfNav" },
  /** The Settings page's menu: `data-jf-settings-nav` on `<html>`. */
  settings: { cookie: "jf_admin_settings_nav", attribute: "jfSettingsNav" },
} as const;

export type CollapsibleMenu = keyof typeof COLLAPSIBLE;

/** Kept for the main sidebar's cookie name. */
export const ADMIN_NAV_COOKIE = COLLAPSIBLE.nav.cookie;

const CHANGE_EVENT = "jf-admin-collapse-change";

/** The menu is collapsed on this page. */
export function isCollapsed(menu: CollapsibleMenu): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset[COLLAPSIBLE[menu].attribute] === "collapsed";
}

/** Collapse or expand one menu on this page and remember it for a year. Other menus are left alone. */
export function setCollapsed(menu: CollapsibleMenu, collapsed: boolean): void {
  if (typeof document === "undefined") return;
  const { cookie, attribute } = COLLAPSIBLE[menu];
  const root = document.documentElement;
  if (collapsed) root.dataset[attribute] = "collapsed";
  else delete root.dataset[attribute];
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = collapsed
    ? `${cookie}=collapsed; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
    : `${cookie}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

/** Whether `menu` is collapsed, kept in step with `setCollapsed`. Hydrates as expanded, then reads the page. */
export function useCollapsed(menu: CollapsibleMenu): boolean {
  const read = useCallback(() => isCollapsed(menu), [menu]);
  return useSyncExternalStore(subscribe, read, () => false);
}

/** The main sidebar is collapsed on this page. */
export function isNavCollapsed(): boolean {
  return isCollapsed("nav");
}

/** Collapse or expand the main sidebar. */
export function setNavCollapsed(collapsed: boolean): void {
  setCollapsed("nav", collapsed);
}

/** Whether the main sidebar is collapsed. */
export function useNavCollapsed(): boolean {
  return useCollapsed("nav");
}
