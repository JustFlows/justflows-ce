// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useState } from "react";
import type { TypeSettings } from "../ContentTypeSettingsFields";
import type { LocalizedLabel } from "../../config/admin-nav";

/** One custom field a content type defines. */
export interface ContentTypeField {
  key: string;
  label: string;
  type: "text" | "textarea" | "richtext" | "number" | "boolean" | "media" | "date" | "select";
  required: boolean;
  options?: string[];
}

export interface ContentTypeInfo {
  label: string;
  fields: ContentTypeField[];
  settings: TypeSettings;
  cacheControlEditable: boolean;
  /** `blocks` when entries are edited on the block canvas, `fields` for a form only. */
  editor: "blocks" | "fields";
}

/** GET JSON, or `null` when the request fails. */
async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** The content type an entry belongs to: label, custom fields, settings, and which editor it uses. */
export function useContentTypeInfo(slug: string | undefined): ContentTypeInfo | null {
  const [info, setInfo] = useState<ContentTypeInfo | null>(null);
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    void getJson<{ type?: { label?: string; fields?: ContentTypeField[]; editor?: string; settings?: TypeSettings; cacheControlEditable?: boolean } }>(
      `/api/content-types/${encodeURIComponent(slug)}`,
    ).then((body) => {
      if (cancelled) return;
      const type = body?.type;
      setInfo({
        label: type?.label ?? slug,
        fields: type?.fields ?? [],
        settings: type?.settings ?? {},
        cacheControlEditable: type?.cacheControlEditable === true && slug !== "account",
        editor: type?.editor === "blocks" || slug === "page" ? "blocks" : "fields",
      });
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);
  return info;
}

export interface SiteLanguage {
  code: string;
  nativeName: string;
  isDefault?: boolean;
}

/** The site's active languages and its default one. */
export function useActiveLanguages(): { languages: SiteLanguage[]; defaultLocale: string } {
  const [languages, setLanguages] = useState<SiteLanguage[]>([]);
  useEffect(() => {
    let cancelled = false;
    void getJson<{ languages?: SiteLanguage[] }>("/api/languages/active").then((body) => {
      if (!cancelled) setLanguages(body?.languages ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return { languages, defaultLocale: languages.find((language) => language.isDefault)?.code ?? languages[0]?.code ?? "en-US" };
}

/**
 * Which entries are the site's home and blog pages, the site's time zone, and
 * the actions that change those pages (they need `design:manage` on the server).
 */
export function useSitePages() {
  const [state, setState] = useState<{ homePageId: string | null; blogPageId: string | null; timezone: string }>({
    homePageId: null,
    blogPageId: null,
    timezone: "UTC",
  });
  const [busy, setBusy] = useState<"home" | "blog" | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getJson<{ home_page_id?: string | null; blog_page_id?: string | null; timezone?: string }>("/api/settings").then((data) => {
      if (cancelled || !data) return;
      setState({
        homePageId: typeof data.home_page_id === "string" ? data.home_page_id : null,
        blogPageId: typeof data.blog_page_id === "string" ? data.blog_page_id : null,
        timezone: data.timezone ?? "UTC",
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Make `contentId` the home or blog page, or stop using it (`null`). Rejects with the server's message. */
  const setSitePage = useCallback(async (which: "home" | "blog", contentId: string | null) => {
    setBusy(which);
    try {
      const res = await fetch(`/api/settings/${which}-page`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentId }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; homePageId?: string | null; blogPageId?: string | null };
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setState((current) =>
        which === "home" ? { ...current, homePageId: data.homePageId ?? null } : { ...current, blogPageId: data.blogPageId ?? null },
      );
    } finally {
      setBusy(null);
    }
  }, []);

  return { ...state, busy, setSitePage };
}

/** One field of a plugin's editor panel, as `GET /api/plugins/editor-panels` returns it. */
export interface EditorPanelField {
  key: string;
  type: "text" | "textarea" | "url" | "image" | "checkbox";
  label: LocalizedLabel;
  hint?: LocalizedLabel;
  placeholder?: LocalizedLabel;
}

/** A content editor section an active plugin declares in its manifest. */
export interface EditorPanel {
  pluginId: string;
  id: string;
  title: LocalizedLabel;
  indexableOnly?: boolean;
  fields?: EditorPanelField[];
  app?: string;
  catalogs?: Record<string, string>;
}

/** Editor sections active plugins declare (`editorPanels` in their manifest). */
export function useEditorPanels(): EditorPanel[] {
  const [panels, setPanels] = useState<EditorPanel[]>([]);
  useEffect(() => {
    let cancelled = false;
    void getJson<{ panels?: EditorPanel[] }>("/api/plugins/editor-panels").then((body) => {
      if (!cancelled) setPanels(Array.isArray(body?.panels) ? body.panels : []);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return panels;
}

export interface TranslationSummary {
  id: string;
  locale: string;
  title: string;
  status: string;
}

/** Every language version of an entry (its translation group). */
export function useTranslations(groupId: string | undefined): TranslationSummary[] {
  const [items, setItems] = useState<TranslationSummary[]>([]);
  useEffect(() => {
    if (!groupId) return;
    let cancelled = false;
    void getJson<{ items?: TranslationSummary[] }>(`/api/content?translationGroupId=${encodeURIComponent(groupId)}&limit=20`).then((body) => {
      if (!cancelled) setItems(Array.isArray(body?.items) ? body.items : []);
    });
    return () => {
      cancelled = true;
    };
  }, [groupId]);
  return items;
}

/** The public address of an entry: `/<slug>`, prefixed with its language unless it is the default one. */
export function entryPublicPath(locale: string, slug: string, defaultLocale: string): string {
  const path = `/${slug}`;
  return locale === defaultLocale ? path : `/${locale}${path}`;
}

/**
 * Whether an entry is edited as a form first: its type is set to Custom
 * fields, or a plugin embeds its own editor for the type (product data, say)
 * and the type does not ask for the block builder. Everything else opens on
 * the block canvas with these settings beside it.
 */
export function editsAsForm(editorSetting: string | undefined, pluginEditorCount: number): boolean {
  return editorSetting === "fields" || (editorSetting !== "blocks" && pluginEditorCount > 0);
}
