// SPDX-License-Identifier: MIT

/**
 * Every page in the Settings column lives under `/admin/settings`. These
 * pages had their own top-level addresses before; the old address of each
 * (and everything below it) still works and moves to the new one, so
 * bookmarks, emails, docs and plugin links keep opening the right page.
 *
 * Pure data, shared by the server (which redirects a full page load) and the
 * admin client (which redirects in-app links): keep it free of imports.
 */
export const LEGACY_SETTINGS_PATHS: ReadonlyArray<readonly [from: string, to: string]> = [
  ["/admin/languages", "/admin/settings/languages"],
  ["/admin/emails", "/admin/settings/emails"],
  ["/admin/redirects", "/admin/settings/redirects"],
  ["/admin/users/me", "/admin/settings/account"],
  ["/admin/data-requests", "/admin/settings/data-requests"],
  ["/admin/security/account", "/admin/settings/account"],
  ["/admin/security", "/admin/settings/security"],
  ["/admin/tools", "/admin/settings/tools"],
  ["/admin/backups", "/admin/settings/backups"],
  ["/admin/updates", "/admin/settings/updates"],
  ["/admin/webhooks", "/admin/settings/webhooks"],
  ["/admin/health", "/admin/settings/diagnostics"],
];

/**
 * The current address of a Settings page reached by its old address, or
 * `null` when `pathname` is not an old address. Matches the old path itself
 * and anything below it (`/admin/security/audit` → `/admin/settings/security/audit`);
 * the first entry that matches wins, so a more specific path is listed first.
 */
export function currentSettingsPath(pathname: string): string | null {
  for (const [from, to] of LEGACY_SETTINGS_PATHS) {
    if (pathname === from) return to;
    if (pathname.startsWith(`${from}/`)) return `${to}${pathname.slice(from.length)}`;
  }
  return null;
}
