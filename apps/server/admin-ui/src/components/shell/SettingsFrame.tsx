// SPDX-License-Identifier: MIT
import { useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Link, useNavigate } from "../../admin-router";
import { internalAdminPath } from "../../admin-path";
import { findNavItemForPath, navLabel, type NavDomain, type NavItem } from "../../config/admin-nav";
import { useT } from "../../i18n/I18nProvider";
import { matchesWords } from "../../lib/match-words";
import { NavGlyph } from "../Icon";

/** A settings section's heading: the general section is "General", the others keep their names. */
export function settingsGroupLabel(t: (key: string) => string, section: NavDomain, locale: string): string {
  return section.slug === "system" ? t("nav.groups.settingsGeneral") : navLabel(t, section, locale);
}

/** Every settings page that matches the query, with its section, in menu order. */
export function searchSettings(
  sections: readonly NavDomain[],
  query: string,
  label: (item: NavItem) => string,
  groupLabel: (section: NavDomain) => string,
): Array<{ item: NavItem; section: NavDomain }> {
  const out: Array<{ item: NavItem; section: NavDomain }> = [];
  for (const section of sections) {
    for (const item of section.items) {
      if (matchesWords(query, [label(item), groupLabel(section)])) out.push({ item, section });
    }
  }
  return out;
}

/**
 * The one Settings page: every settings, people, security and maintenance
 * screen sits in it, listed by section in a column with a search that finds
 * any of them by name. The screen chosen shows beside the list.
 */
export function SettingsFrame({ sections, children }: { sections: NavDomain[]; children: ReactNode }) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const pathname = internalAdminPath(useLocation().pathname);
  const [query, setQuery] = useState("");
  const current = findNavItemForPath(pathname, sections);
  const label = (item: NavItem) => navLabel(t, item, locale);
  const groupLabel = (section: NavDomain) => settingsGroupLabel(t, section, locale);
  const results = query.trim() ? searchSettings(sections, query, label, groupLabel) : [];

  const row = (item: NavItem, hint?: string) => (
    <Link key={item.to} to={item.to} className="jf-settings__link" aria-current={current?.to === item.to ? "page" : undefined}>
      <NavGlyph icon={item.icon} className="jf-settings__icon" />
      <span className="jf-settings__text">
        <span>{label(item)}</span>
        {hint ? <span className="jf-settings__hint">{hint}</span> : null}
      </span>
    </Link>
  );

  return (
    <div className="jf-settings">
      <aside className="jf-settings__nav">
        <h2 className="jf-settings__title">{t("nav.groups.settings")}</h2>
        <label className="jf-settings__search">
          <span className="jf-sr-only">{t("settings.search.label")}</span>
          <NavGlyph icon="search" className="jf-settings__searchicon" />
          <input
            className="jf-input"
            type="search"
            value={query}
            placeholder={t("settings.search.label")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && results[0]) {
                event.preventDefault();
                navigate(results[0].item.to);
                setQuery("");
              }
            }}
          />
        </label>
        <nav aria-label={t("nav.groups.settings")}>
          {query.trim() ? (
            results.length ? (
              <div className="jf-settings__group">{results.map(({ item, section }) => row(item, groupLabel(section)))}</div>
            ) : (
              <p className="jf-settings__empty" role="status">
                {t("settings.search.empty", { query: query.trim() })}
              </p>
            )
          ) : (
            sections.map((section) => (
              <div key={section.slug} className="jf-settings__group" role="group" aria-labelledby={`jf-settings-${section.slug}`}>
                <span className="jf-settings__heading" id={`jf-settings-${section.slug}`}>
                  {groupLabel(section)}
                </span>
                {section.items.map((item) => row(item))}
              </div>
            ))
          )}
        </nav>
      </aside>
      <div className="jf-settings__page">{children}</div>
    </div>
  );
}
