// SPDX-License-Identifier: MIT
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { initialJson } from "../ssr-data";
import { useSessionRole } from "./SessionProvider";

const PREF_KEY = "developer_mode";

type Preferences = { preferences?: Record<string, { enabled?: unknown } | undefined> };

/**
 * The saved choice, or `null` when the user never chose. Developer mode only
 * changes which screens the menu shows; the server still checks every request.
 */
function storedChoice(data: Preferences | null | undefined): boolean | null {
  const value = data?.preferences?.[PREF_KEY]?.enabled;
  return typeof value === "boolean" ? value : null;
}

/** Role default when the user never chose: administrators build sites, everyone else edits them. */
export function developerModeDefault(role: string | null): boolean {
  return role === "administrator";
}

type DeveloperMode = { enabled: boolean; setEnabled: (enabled: boolean) => void };

const DeveloperModeContext = createContext<DeveloperMode>({ enabled: false, setEnabled: () => {} });

export function DeveloperModeProvider({ children }: { children: ReactNode }) {
  const role = useSessionRole();
  const [choice, setChoice] = useState<boolean | null>(() => storedChoice(initialJson<Preferences>("/api/preferences")));

  useEffect(() => {
    let cancelled = false;
    fetch("/api/preferences", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<Preferences>) : null))
      .then((data) => {
        if (!cancelled && data) setChoice(storedChoice(data));
      })
      .catch(() => {
        /** Offline or route unavailable: keep the role default. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setEnabled = useCallback((enabled: boolean) => {
    setChoice(enabled);
    void fetch(`/api/preferences/${PREF_KEY}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    }).catch(() => {
      /** Best effort: the switch still applies for this visit. */
    });
  }, []);

  const value = useMemo(
    () => ({ enabled: choice ?? developerModeDefault(role), setEnabled }),
    [choice, role, setEnabled],
  );
  return <DeveloperModeContext.Provider value={value}>{children}</DeveloperModeContext.Provider>;
}

export function useDeveloperMode(): DeveloperMode {
  return useContext(DeveloperModeContext);
}
