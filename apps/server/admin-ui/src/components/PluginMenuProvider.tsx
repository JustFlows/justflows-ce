import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ContentTypeMenu } from "../lib/content-type-navigation";
import { buildNavDomains, type LocalizedLabel, type NavDomain, type PluginMenuItem } from "../config/admin-nav";

/** A search (⌘K) action an active plugin declares in `adminActions`. */
export interface PluginAdminAction {
  pluginId: string;
  id: string;
  label: LocalizedLabel;
  /** Absolute `/admin/plugins/<id>/…` page the action opens. */
  path: string;
  icon?: string;
  keywords?: string[];
}

const PLUGIN_ACTION_PATH = /^\/admin\/plugins\/[a-z0-9.-]+(?:\/[a-z0-9-]+)*$/;

/** Keep well-formed actions whose page lies inside the owning plugin's admin area. */
function parseActions(value: unknown): PluginAdminAction[] {
  if (!Array.isArray(value)) return [];
  return value.filter((raw): raw is PluginAdminAction => {
    if (!raw || typeof raw !== "object") return false;
    const action = raw as Partial<PluginAdminAction>;
    return (
      typeof action.pluginId === "string" &&
      typeof action.id === "string" &&
      (typeof action.label === "string" || (typeof action.label === "object" && action.label !== null)) &&
      typeof action.path === "string" &&
      PLUGIN_ACTION_PATH.test(action.path) &&
      (action.path === `/admin/plugins/${action.pluginId}` || action.path.startsWith(`/admin/plugins/${action.pluginId}/`))
    );
  });
}
import { initialJson } from "../ssr-data";
import { useSession } from "./SessionProvider";

interface PluginMenuValue {
  /** Admin pages owned by the plugins currently installed. */
  items: PluginMenuItem[];
  /** Search actions active plugins declare. */
  actions: PluginAdminAction[];
  contentTypes: ContentTypeMenu[];
  /** Core domains with the plugin pages merged in. */
  domains: NavDomain[];
  loading: boolean;
  /** Re-read after an install, activation change, or delete. */
  refresh: () => Promise<void>;
}

const PluginMenuContext = createContext<PluginMenuValue | null>(null);

function isMenuItem(raw: unknown): raw is PluginMenuItem {
  if (!raw || typeof raw !== "object") return false;
  const item = raw as Record<string, unknown>;
  return (
    typeof item.pluginId === "string" &&
    typeof item.id === "string" &&
    typeof item.label === "string" &&
    typeof item.path === "string" &&
    item.path.startsWith("/admin/")
  );
}

export function PluginMenuProvider({ children }: { children: ReactNode }) {
  const { session, loading: sessionLoading } = useSession();
  const initialMenu = initialJson<{ items?: unknown; actions?: unknown }>("/api/plugins/admin-menu");
  const initial = initialMenu?.items;
  const initialItems = Array.isArray(initial) ? initial.filter(isMenuItem) : [];
  const [actions, setActions] = useState<PluginAdminAction[]>(() => parseActions(initialMenu?.actions));
  const [contentTypes, setContentTypes] = useState<ContentTypeMenu[]>(() => initialJson<{ types?: ContentTypeMenu[] }>("/api/content-types")?.types ?? []);
  const [items, setItems] = useState<PluginMenuItem[]>(initialItems);
  const [loading, setLoading] = useState(!Array.isArray(initial));

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/plugins/admin-menu", { cache: "no-store" });
      if (!res.ok) {
        // A signed-out or erroring host simply contributes no extra pages.
        setItems([]);
        setActions([]);
        return;
      }
      const data = (await res.json()) as { items?: unknown; actions?: unknown };
      setItems(Array.isArray(data.items) ? data.items.filter(isMenuItem) : []);
      setActions(parseActions(data.actions));
    } catch {
      setItems([]);
      setActions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // No point asking for admin-only plugin pages before a session exists —
    // it only ever 401s (every consumer of this menu renders inside the
    // authenticated shell anyway) and SessionProvider skips itself on
    // pre-auth pages, where `session` never resolves at all. While the
    // session check is still in flight, leave `loading` alone rather than
    // flipping it to false early — that would let a consumer (PluginHostPage)
    // read an empty menu as "confirmed empty" and navigate away before the
    // real fetch below ever gets a chance to run.
    if (sessionLoading) return;
    if (!session) {
      setItems([]);
      setLoading(false);
      return;
    }
    void refresh();
  }, [sessionLoading, session, refresh]);

  useEffect(() => {
    if (!session || sessionLoading) return;
    let cancelled = false;
    async function refreshTypes() {
      try {
        const res = await fetch("/api/content-types");
        if (!res.ok) return;
        const data = await res.json() as { types?: ContentTypeMenu[] };
        if (!cancelled && Array.isArray(data.types)) setContentTypes(data.types);
      } catch {}
    }
    void refreshTypes();
    window.addEventListener("jf-content-types-changed", refreshTypes);
    return () => { cancelled = true; window.removeEventListener("jf-content-types-changed", refreshTypes); };
  }, [session, sessionLoading]);

  const value = useMemo(
    () => ({ items, actions, contentTypes, domains: buildNavDomains(items), loading, refresh }),
    [items, actions, contentTypes, loading, refresh],
  );

  return <PluginMenuContext.Provider value={value}>{children}</PluginMenuContext.Provider>;
}

/** The installed plugins' admin pages, or none outside a `PluginMenuProvider`. */
export function usePluginMenuItems(): PluginMenuItem[] {
  return useContext(PluginMenuContext)?.items ?? [];
}

export function usePluginMenu(): PluginMenuValue {
  const ctx = useContext(PluginMenuContext);
  if (!ctx) throw new Error("usePluginMenu must be used within PluginMenuProvider");
  return ctx;
}

/** Shared catalog for navigation and dashboard shortcuts; empty outside the shell. */
export function useContentTypeMenu(): ContentTypeMenu[] {
  return useContext(PluginMenuContext)?.contentTypes ?? [];
}
