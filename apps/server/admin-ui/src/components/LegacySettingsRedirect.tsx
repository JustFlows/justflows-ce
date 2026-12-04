// SPDX-License-Identifier: MIT
import { useLocation } from "react-router-dom";
import { Navigate } from "../admin-router";
import { internalAdminPath } from "../admin-path";
import { currentSettingsPath } from "../../../src/lib/admin/settings-paths";

/**
 * A Settings page's old address (`/admin/languages`, `/admin/security/audit`,
 * `/admin/users/me`) opens its page under `/admin/settings`, with the same
 * query and hash, so in-app links, plugins and bookmarks keep working.
 */
export function LegacySettingsRedirect() {
  const { pathname, search, hash } = useLocation();
  const target = currentSettingsPath(internalAdminPath(pathname)) ?? "/admin/settings";
  return <Navigate to={{ pathname: target, search, hash }} replace />;
}
