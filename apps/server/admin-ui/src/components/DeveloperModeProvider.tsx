// SPDX-License-Identifier: MIT
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useSessionRole } from "./SessionProvider";
import { useUserPreference } from "./useUserPreference";

/**
 * The saved choice, or `null` when the user never chose. Developer mode only
 * changes which screens the menu shows; the server still checks every request.
 */
function parseDeveloperMode(raw: unknown): { enabled: boolean } | null {
  const enabled = (raw as { enabled?: unknown } | null | undefined)?.enabled;
  return typeof enabled === "boolean" ? { enabled } : null;
}

/** Role default when the user never chose: administrators build sites, everyone else edits them. */
export function developerModeDefault(role: string | null): boolean {
  return role === "administrator";
}

type DeveloperMode = { enabled: boolean; setEnabled: (enabled: boolean) => void };

const DeveloperModeContext = createContext<DeveloperMode>({ enabled: false, setEnabled: () => {} });

export function DeveloperModeProvider({ children }: { children: ReactNode }) {
  const role = useSessionRole();
  const [choice, save] = useUserPreference("developer_mode", parseDeveloperMode);
  const value = useMemo(
    () => ({ enabled: choice?.enabled ?? developerModeDefault(role), setEnabled: (enabled: boolean) => save({ enabled }) }),
    [choice, role, save],
  );
  return <DeveloperModeContext.Provider value={value}>{children}</DeveloperModeContext.Provider>;
}

export function useDeveloperMode(): DeveloperMode {
  return useContext(DeveloperModeContext);
}
