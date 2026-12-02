// SPDX-License-Identifier: MIT
import { useState } from "react";
import { Link } from "../../../admin-router";
import { useUserPreference } from "../../../components/useUserPreference";
import { useT } from "../../../i18n/I18nProvider";
import { contentFiltersToParams, type ContentFilters } from "../../../lib/content-list-filters";

export interface SavedView {
  id: string;
  name: string;
  filters: Partial<ContentFilters>;
}

const MAX_VIEWS = 20;

/** The stored preference: `{ views }`. */
export interface StoredViews {
  views: SavedView[];
}

/** Stored views that still look like views; anything else is dropped. */
export function parseSavedViews(raw: unknown): StoredViews | null {
  const views = (raw as { views?: unknown } | null | undefined)?.views;
  if (!Array.isArray(views)) return null;
  return { views: views.filter(
    (view): view is SavedView =>
      Boolean(view) && typeof view.id === "string" && typeof view.name === "string" && typeof view.filters === "object" && view.filters !== null,
  ) };
}

/** A short unique id for a new view, from its name. */
export function viewId(name: string, taken: ReadonlySet<string>): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "view";
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

/**
 * The user's own saved list views as links, and "Save this view" for the
 * filters in use. Views follow the account (user preference `content_views`).
 */
export function SavedViews({ filters, isFiltered }: { filters: ContentFilters; isFiltered: boolean }) {
  const { t } = useT();
  const [stored, save] = useUserPreference("content_views", parseSavedViews);
  const views = stored?.views ?? [];
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const current = contentFiltersToParams(filters).toString();

  function add() {
    const clean = name.trim().slice(0, 60);
    if (!clean) return;
    const id = viewId(clean, new Set(views.map((view) => view.id)));
    const saved: Partial<ContentFilters> = Object.fromEntries(contentFiltersToParams(filters));
    save({ views: [...views, { id, name: clean, filters: saved }].slice(-MAX_VIEWS) });
    setName("");
    setNaming(false);
  }

  return (
    <div className="jf-views" aria-label={t("content.list.views.label")} role="group">
      {views.map((view) => {
        const query = contentFiltersToParams(view.filters).toString();
        return (
          <span key={view.id} className="jf-views__view">
            <Link className="jf-views__link" to={query ? `/admin/content?${query}` : "/admin/content"} aria-current={query === current ? "true" : undefined}>
              {view.name}
            </Link>
            <button
              type="button"
              className="jf-views__remove"
              aria-label={t("content.list.views.remove", { name: view.name })}
              onClick={() => save({ views: views.filter((other) => other.id !== view.id) })}
            >
              ×
            </button>
          </span>
        );
      })}
      {naming ? (
        <form
          className="jf-views__form"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <label className="jf-sr-only" htmlFor="jf-view-name">
            {t("content.list.views.name")}
          </label>
          <input
            id="jf-view-name"
            className="jf-input jf-input--sm"
            value={name}
            maxLength={60}
            autoFocus
            placeholder={t("content.list.views.name")}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setNaming(false)}
          />
          <button type="submit" className="jf-btn jf-btn--primary jf-btn--sm" disabled={!name.trim()}>
            {t("content.list.views.save")}
          </button>
          <button type="button" className="jf-btn jf-btn--ghost jf-btn--sm" onClick={() => setNaming(false)}>
            {t("common.cancel")}
          </button>
        </form>
      ) : isFiltered && views.length < MAX_VIEWS ? (
        <button type="button" className="jf-views__add" onClick={() => setNaming(true)}>
          + {t("content.list.views.saveCurrent")}
        </button>
      ) : null}
    </div>
  );
}
