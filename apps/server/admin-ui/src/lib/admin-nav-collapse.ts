// SPDX-License-Identifier: MIT
import { useSyncExternalStore } from "react";

/**
 * Whether the admin sidebar shows icons only, per browser. The server reads
 * the same cookie and sets `data-jf-nav="collapsed"` on `<html>` while
 * rendering, so the page never flashes the wide menu first.
 * Keep the name in sync with `ADMIN_NAV_COOKIE` in `src/lib/admin/admin-ssr.ts`.
 */
export const ADMIN_NAV_COOKIE = "jf_admin_nav";

const CHANGE_EVENT = "jf-admin-nav-change";

/** The sidebar is collapsed on this page. */
export function isNavCollapsed(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.jfNav === "collapsed";
}

/** Collapse or expand the sidebar on this page and remember it for a year. */
export function setNavCollapsed(collapsed: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (collapsed) root.dataset.jfNav = "collapsed";
  else delete root.dataset.jfNav;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = collapsed
    ? `${ADMIN_NAV_COOKIE}=collapsed; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
    : `${ADMIN_NAV_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener);
  return () => window.removeEventListener(CHANGE_EVENT, listener);
}

/** The collapsed state, kept in step with `setNavCollapsed`. Hydrates as expanded, then reads the page. */
export function useNavCollapsed(): boolean {
  return useSyncExternalStore(subscribe, isNavCollapsed, () => false);
}
