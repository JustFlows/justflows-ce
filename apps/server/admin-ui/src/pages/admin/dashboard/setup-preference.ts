// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useState } from "react";

/**
 * Whether an administrator hid the setup checklist on Home. Stored under the
 * `dashboard_welcome` preference the earlier welcome panel used, so someone
 * who dismissed that panel does not see the checklist come back.
 */

const STORAGE_KEY = "jf_dashboard_welcome";
const PREF_KEY = "dashboard_welcome";

export interface WelcomeState {
  dismissed: boolean;
  collapsed: boolean;
}

const DEFAULT_STATE: WelcomeState = { dismissed: false, collapsed: false };

function coerce(raw: Partial<WelcomeState> | null | undefined): WelcomeState {
  return {
    dismissed: raw?.dismissed === true,
    collapsed: raw?.collapsed === true,
  };
}

function readLocal(): WelcomeState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? coerce(JSON.parse(raw) as Partial<WelcomeState>) : DEFAULT_STATE;
  } catch {
    return DEFAULT_STATE;
  }
}

function writeLocal(state: WelcomeState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode / quota — the server copy still holds the choice */
  }
}

/**
 * Setup-checklist state, mirrored between this browser's localStorage (instant,
 * offline-safe first paint) and the signed-in user's server preference (follows
 * the account across devices). The server copy wins on load; every write goes
 * to both. All network calls are best-effort — offline, the panel keeps working
 * from the local mirror.
 */
export function useSetupPreference(): {
  state: WelcomeState;
  update: (patch: Partial<WelcomeState>) => void;
} {
  const [state, setState] = useState<WelcomeState>(readLocal);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/preferences", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { preferences?: Record<string, Partial<WelcomeState>> } | null) => {
        const remote = data?.preferences?.[PREF_KEY];
        if (cancelled || !remote) return;
        const next = coerce(remote);
        setState(next);
        writeLocal(next);
      })
      .catch(() => {
        /* offline or route unavailable — keep the local value */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback((patch: Partial<WelcomeState>) => {
    setState((prev) => {
      const next = { ...prev, ...patch };
      writeLocal(next);
      void fetch(`/api/preferences/${PREF_KEY}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      }).catch(() => {
        /* best effort — the local mirror holds the choice offline */
      });
      return next;
    });
  }, []);

  return { state, update };
}
