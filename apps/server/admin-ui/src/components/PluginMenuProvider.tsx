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

/** One field on a plugin's Settings page, for settings search (administrators only). */
export interface PluginSettingEntry {
  pluginId: string;
  pluginName: string;
  key: string;
  label: string;
  description?: string;
}

/** Keep well-formed setting labels. */
function parseSettings(value: unknown): PluginSettingEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((raw): raw is PluginSettingEntry => {
    if (!raw || typeof raw !== "object") return false;
    const entry = raw as Partial<PluginSettingEntry>;
    return (
      typeof entry.pluginId === "string" &&
      /^[a-z0-9.-]+$/.test(entry.pluginId) &&
      typeof entry.pluginName === "string" &&
      typeof entry.key === "string" &&
      typeof entry.label === "string" &&
      (entry.description === undefined || typeof entry.description === "string")
    );
  });
}

/** A plugin on hold for this workspace: why, and the same-site path where it is resolved. */
export interface PluginHoldNotice {
  pluginId: string;
  reason: string | null;
  actionPath: string | null;
}

/** Keep well-formed holds; an action path must stay on this site. */
export function parseHolds(value: unknown): PluginHoldNotice[] {
  if (!Array.isArray(value)) return [];
  const out: PluginHoldNotice[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const hold = raw as Partial<PluginHoldNotice>;
    if (typeof hold.pluginId !== "string" || !/^[a-z0-9.-]+$/.test(hold.pluginId)) continue;
    const actionPath = typeof hold.actionPath === "string" && hold.actionPath.startsWith("/") && !hold.actionPath.startsWith("//") && !hold.actionPath.includes("\\")
      ? hold.actionPath
      : null;
    out.push({ pluginId: hold.pluginId, reason: typeof hold.reason === "string" ? hold.reason : null, actionPath });
  }
  return out;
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
  /** Active plugins' setting labels, for settings search. Empty unless the viewer is an administrator. */
  settings: PluginSettingEntry[];
  /** Plugins on hold for this workspace. Their pages show why instead of the plugin. */
  holds: PluginHoldNotice[];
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
  const initialMenu = initialJson<{ items?: unknown; actions?: unknown; settings?: unknown; holds?: unknown }>("/api/plugins/admin-menu");
  const initial = initialMenu?.items;
  const initialItems = Array.isArray(initial) ? initial.filter(isMenuItem) : [];
  const [actions, setActions] = useState<PluginAdminAction[]>(() => parseActions(initialMenu?.actions));
  const [settings, setSettings] = useState<PluginSettingEntry[]>(() => parseSettings(initialMenu?.settings));
  const [holds, setHolds] = useState<PluginHoldNotice[]>(() => parseHolds(initialMenu?.holds));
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
      const data = (await res.json()) as { items?: unknown; actions?: unknown; settings?: unknown; holds?: unknown };
      setItems(Array.isArray(data.items) ? data.items.filter(isMenuItem) : []);
      setActions(parseActions(data.actions));
      setSettings(parseSettings(data.settings));
      setHolds(parseHolds(data.holds));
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
    () => ({ items, actions, settings, holds, contentTypes, domains: buildNavDomains(items), loading, refresh }),
    [items, actions, settings, holds, contentTypes, loading, refresh],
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

/** Active plugins' setting labels for search; empty outside the shell or for non-administrators. */
export function usePluginSettings(): PluginSettingEntry[] {
  return useContext(PluginMenuContext)?.settings ?? [];
}

/** Shared catalog for navigation and dashboard shortcuts; empty outside the shell. */
export function useContentTypeMenu(): ContentTypeMenu[] {
  return useContext(PluginMenuContext)?.contentTypes ?? [];
}
