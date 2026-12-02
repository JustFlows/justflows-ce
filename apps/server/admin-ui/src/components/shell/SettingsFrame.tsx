// SPDX-License-Identifier: MIT
import { useEffect, useId, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Link, useNavigate } from "../../admin-router";
import { internalAdminPath } from "../../admin-path";
import { findNavItemForPath, type NavDomain, type NavItem } from "../../config/admin-nav";
import {
  groupSettingsPages,
  pluginSettingHit,
  SETTING_ENTRIES,
  settingsPageLabel,
  type SettingsGroup,
} from "../../config/settings-registry";
import { useT } from "../../i18n/I18nProvider";
import { matchesWords } from "../../lib/match-words";
import { NavGlyph } from "../Icon";
import { usePluginSettings, type PluginSettingEntry } from "../PluginMenuProvider";
import { useCollapsed } from "../../lib/admin-nav-collapse";
import { CollapseToggle } from "./CollapseToggle";

/** One search hit: a setting or a whole page, with where it lives. */
export interface SettingsHit {
  key: string;
  title: string;
  /** "Security › Sign-in": the group, and the page when the hit is a setting on it. */
  where: string;
  /** Path to open, with `#field` when the hit is one field on the page. */
  to: string;
}

/**
 * Every setting and settings page that matches the query, settings first,
 * then active plugins' settings. A setting is found by its title, its
 * keywords in the admin language, its page and its group; a page by its name
 * and group; a plugin's setting by its label, description and plugin name.
 * Only pages this user may open take part, so a Developer-mode page stays out
 * until that mode is on.
 */
export function searchSettings(
  groups: readonly SettingsGroup[],
  query: string,
  t: (key: string) => string,
  pageLabel: (item: NavItem) => string,
  pluginSettings: readonly PluginSettingEntry[] = [],
): SettingsHit[] {
  const pages = new Map<string, { item: NavItem; group: string }>();
  for (const group of groups)
    for (const item of group.items) pages.set(item.to, { item, group: t(group.labelKey) });
  const hits: SettingsHit[] = [];
  const titles = new Set<string>();
  for (const entry of SETTING_ENTRIES) {
    const page = pages.get(entry.path);
    if (!page) continue;
    const title = t(entry.titleKey);
    const keywords = t(`settings.find.${entry.id}`);
    const label = pageLabel(page.item);
    if (!matchesWords(query, [title, keywords, label, page.group])) continue;
    titles.add(`${entry.path}|${title}`);
    hits.push({
      key: `setting:${entry.id}`,
      title,
      where: title === label ? page.group : `${page.group} › ${label}`,
      to: entry.field ? `${entry.path}#${entry.field}` : entry.path,
    });
  }
  for (const { item, group } of pages.values()) {
    const label = pageLabel(item);
    if (titles.has(`${item.to}|${label}`) || !matchesWords(query, [label, group])) continue;
    hits.push({ key: `page:${item.to}`, title: label, where: group, to: item.to });
  }
  for (const entry of pluginSettings) {
    if (matchesWords(query, [entry.label, entry.description ?? "", entry.pluginName]))
      hits.push(pluginSettingHit(entry, t("shell.groups.plugins")));
  }
  return hits;
}

/**
 * The one Settings page. A column lists the groups (General, Domains &
 * addresses, Languages, Emails, People & roles, Security, Backups & updates,
 * and Developer in Developer mode); the open group shows its pages. Search
 * finds any setting by what it does and opens it at the right field.
 */
export function SettingsFrame({
  sections,
  children,
}: {
  sections: NavDomain[];
  children: ReactNode;
}) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const pathname = internalAdminPath(useLocation().pathname);
  const [query, setQuery] = useState("");
  /** Phones show the page first; the menu opens from "All settings" and shuts again on the next page. */
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  useEffect(() => setMenuOpen(false), [pathname]);
  const groups = groupSettingsPages(sections);
  const current = findNavItemForPath(pathname, sections);
  const pageLabel = (item: NavItem) => settingsPageLabel(t, item, locale);
  const pluginSettings = usePluginSettings();
  /**
   * Collapsed to icons, independent of the main sidebar; it opens over the
   * page while pointed at or focused. A search typed there is cleared when
   * it shuts, so the narrow column never hides results behind its icons.
   */
  const collapsed = useCollapsed("settings");
  const clearWhenShut = (event: {
    type: string;
    currentTarget: HTMLElement;
    relatedTarget: EventTarget | null;
  }) => {
    if (!collapsed) return;
    const nav = event.currentTarget;
    /** On blur, `relatedTarget` is where focus goes; on mouse leave, focus may still be inside. */
    const focusInside =
      event.type === "blur"
        ? event.relatedTarget instanceof Node && nav.contains(event.relatedTarget)
        : nav.contains(document.activeElement);
    const pointerInside = event.type === "blur" && nav.matches(":hover");
    if (!focusInside && !pointerInside) setQuery("");
  };
  const hits = query.trim() ? searchSettings(groups, query, t, pageLabel, pluginSettings) : [];
  const open = (to: string) => {
    navigate(to);
    setQuery("");
  };

  const groupRow = (group: SettingsGroup) => {
    const active = group.items.some((item) => item.to === current?.to);
    return (
      <li key={group.id}>
        <Link
          to={group.items[0]!.to}
          className="jf-settings__link"
          aria-current={active && group.items.length === 1 ? "page" : active ? "true" : undefined}
        >
          <NavGlyph icon={group.icon} className="jf-settings__icon" />
          <span className="jf-settings__text">{t(group.labelKey)}</span>
        </Link>
        {active && group.items.length > 1 && (
          <ul className="jf-settings__pages">
            {group.items.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  className="jf-settings__sublink"
                  aria-current={current?.to === item.to ? "page" : undefined}
                >
                  {pageLabel(item)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const developer = groups.find((group) => group.id === "developer");
  return (
    <div className="jf-settings">
      <aside className="jf-settings__nav" onMouseLeave={clearWhenShut} onBlur={clearWhenShut}>
        <div className="jf-settings__head">
          <h2 className="jf-settings__title">{t("nav.groups.settings")}</h2>
          <CollapseToggle
            menu="settings"
            className="jf-settings__collapse"
            collapseLabel={t("settings.collapseMenu")}
            expandLabel={t("settings.expandMenu")}
          />
          <button
            type="button"
            className="jf-btn jf-btn--ghost jf-btn--sm jf-settings__menutoggle"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <NavGlyph icon="menu" />
            {t("settings.allSettings")}
          </button>
        </div>
        <div className="jf-settings__menu" id={menuId} data-open={menuOpen ? "true" : undefined}>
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
                if (event.key === "Enter" && hits[0]) {
                  event.preventDefault();
                  open(hits[0].to);
                }
                if (event.key === "Escape") setQuery("");
              }}
            />
          </label>
          <nav aria-label={t("nav.groups.settings")}>
            {query.trim() ? (
              hits.length ? (
                <>
                  <p className="jf-settings__count" role="status">
                    {t("settings.search.results", { count: hits.length, query: query.trim() })}
                  </p>
                  <ul className="jf-settings__hits">
                    {hits.map((hit) => (
                      <li key={hit.key}>
                        <Link to={hit.to} className="jf-settings__hit" onClick={() => setQuery("")}>
                          <span className="jf-settings__hitwhere">{hit.where}</span>
                          <span className="jf-settings__hittitle">{hit.title}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="jf-settings__empty" role="status">
                  {t("settings.search.empty", { query: query.trim() })}
                </p>
              )
            ) : (
              <>
                <ul className="jf-settings__groups">
                  {groups.filter((group) => group.id !== "developer").map(groupRow)}
                </ul>
                {developer && (
                  <div
                    className="jf-settings__developer"
                    role="group"
                    aria-labelledby="jf-settings-developer"
                  >
                    <span className="jf-settings__heading" id="jf-settings-developer">
                      {t(developer.labelKey)}
                    </span>
                    <ul className="jf-settings__groups">
                      {developer.items.map((item) => (
                        <li key={item.to}>
                          <Link
                            to={item.to}
                            className="jf-settings__link"
                            aria-current={current?.to === item.to ? "page" : undefined}
                          >
                            <NavGlyph icon={item.icon} className="jf-settings__icon" />
                            <span className="jf-settings__text">{pageLabel(item)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </nav>
        </div>
      </aside>
      <div className="jf-settings__page">{children}</div>
    </div>
  );
}
