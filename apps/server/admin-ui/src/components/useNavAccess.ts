// SPDX-License-Identifier: MIT
import { useCallback, useMemo } from "react";
import { canAccessPath, operatorPluginPages, pluginCapabilities, pluginPageRoles, type NavAudience } from "../config/admin-nav";
import { usePluginMenuItems } from "./PluginMenuProvider";
import { useOptionalSession } from "./SessionProvider";

/**
 * Who is looking and which admin pages they may open, for the menu, search
 * and Home. UX only: the server still checks every request.
 */
export function useNavAccess(): {
  role: string | null;
  audience: NavAudience | undefined;
  canOpen: (path: string) => boolean;
} {
  const session = useOptionalSession();
  const role = session?.role ?? null;
  const pluginItems = usePluginMenuItems();
  const audience = useMemo<NavAudience | undefined>(
    () =>
      session
        ? {
            installationRoot: session.installationRoot === true,
            platformOperator: session.platformOperator === true,
            disabledPaths: session.disabledPaths,
            pluginPageRoles: pluginPageRoles(pluginItems),
            pluginCapabilities: pluginCapabilities(pluginItems),
            operatorPages: operatorPluginPages(pluginItems),
            capabilities: session.capabilities,
          }
        : undefined,
    [session, pluginItems],
  );
  const canOpen = useCallback((path: string) => canAccessPath(role, path, audience), [role, audience]);
  return { role, audience, canOpen };
}
