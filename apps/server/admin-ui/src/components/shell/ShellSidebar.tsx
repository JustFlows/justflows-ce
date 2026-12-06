// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Link } from "../../admin-router";
import { internalAdminPath } from "../../admin-path";
import {
  ADMIN_DASHBOARD,
  contentListPath,
  findNavItemForPath,
  isDomainActive,
  navLabel,
  type NavDomain,
  type NavItem,
} from "../../config/admin-nav";
import { useT } from "../../i18n/I18nProvider";
import { NavGlyph } from "../Icon";
import { useContentTypeMenu, usePluginMenuItems } from "../PluginMenuProvider";
import { useSiteIdentity } from "../SiteIdentity";
import { useDeveloperMode } from "../DeveloperModeProvider";
import { Switch } from "../ui/Switch";
import { CollapseToggle } from "./CollapseToggle";
import { UserMenu } from "./UserMenu";
import { useContentCounts } from "./useContentCounts";
import { usePendingComments } from "./usePendingComments";
import { usePluginBadges } from "./usePluginBadges";
import { usePluginVisibility } from "./usePluginVisibility";

/** Core content pages the Content group does not list: the all-entries list (each type has its own link) and the trash (reached from the list). */
const CONTENT_HIDDEN = new Set(["/admin/content", "/admin/trash"]);
/** Labels the Plugins group gives the core extension pages. */
const EXTENSION_LABEL: Record<string, string> = {
  "/admin/plugins": "nav.managePlugins",
  "/admin/marketplace": "nav.getPlugins",
};

function NavRow({
  to,
  icon,
  label,
  active,
  trailing,
  signal,
  badge,
}: {
  to: string;
  icon: string;
  label: string;
  active: boolean;
  trailing?: string;
  /** Something waits here ("2 waiting"): a dot, named for screen readers and on hover. */
  signal?: string;
  /** A plugin's badge ("3 new"), from its own badge route. */
  badge?: string;
}) {
  return (
    <Link to={to} className="jf-nav__link" aria-current={active ? "page" : undefined}>
      <NavGlyph icon={icon} />
      <span className="jf-nav__label">{label}</span>
      {trailing ? (
        <span className="jf-nav__trailing">
          <span className="jf-sr-only">,</span> {trailing}
        </span>
      ) : null}
      {badge ? (
        <span className="jf-nav__badge">
          <span className="jf-sr-only">,</span> {badge}
        </span>
      ) : null}
      {signal ? (
        <span className="jf-nav__dot" title={signal}>
          <span className="jf-sr-only">, {signal}</span>
        </span>
      ) : null}
    </Link>
  );
}

/**
 * The admin sidebar: the site at the top, then only where people work —
 * Home; Content (each content type, media, comments); Site (Design, Users);
 * Plugins (each plugin, managing and getting plugins) — and Settings,
 * Developer mode and the signed-in user at the bottom. Settings, security
 * and system pages are not listed here; they live on the Settings page.
 */
export function ShellSidebar({
  domains,
  open,
  onLogout,
  version,
}: {
  /** Sections this user may open, already filtered for Developer mode. */
  domains: NavDomain[];
  /** The phone drawer is open. */
  open: boolean;
  onLogout: () => void;
  version: string;
}) {
  const { t, locale } = useT();
  const location = useLocation();
  const pathname = internalAdminPath(location.pathname);
  const typeParam = new URLSearchParams(location.search).get("type");
  const identity = useSiteIdentity();
  const types = useContentTypeMenu();
  const pluginItems = usePluginMenuItems();
  const { enabled: developerMode, setEnabled } = useDeveloperMode();
  const currentItem = findNavItemForPath(pathname, domains);
  const isCurrent = (item: NavItem) => currentItem?.to === item.to;
  /** Plugin rows with a `visibility` route are listed only once it answers `{ visible: true }`. */
  const visible = usePluginVisibility(domains.flatMap((entry) => entry.items.flatMap((item) => item.visibilityUrl ?? [])));
  const listed = (entry: NavDomain): NavDomain => ({
    ...entry,
    items: entry.items.filter((item) => !item.visibilityUrl || visible[item.visibilityUrl] === true),
  });
  const domain = (slug: string) => {
    const found = domains.find((entry) => entry.slug === slug);
    return found ? listed(found) : undefined;
  };

  const content = domain("content");
  const design = domain("appearance");
  const pluginSections = domains
    .filter((entry) => entry.slug.startsWith("plugin:"))
    .map(listed)
    .filter((entry) => entry.items.length > 0);
  const extensions = domain("extensions");
  const settings = domains.filter((entry) => entry.group === "settings");
  const platform = domain("platform");
  /** The users list is a site-level page of its own, listed under Site. */
  const usersItem = domain("people")?.items[0];
  /** Types a plugin lists on its own page (products, say) appear under that plugin, not here. */
  /**
   * Every content type is listed under Content. A type a plugin lists on its
   * own page (Shop's products, say) links to that page; the rest open the
   * content list for their type.
   */
  const counts = useContentCounts();
  const pendingComments = usePendingComments(
    Boolean(content?.items.some((item) => item.to === "/admin/comments")),
  );
  const typeRows = types.map((type) => {
    const pluginList = contentListPath(pluginItems, type.slug);
    return {
      type,
      to: pluginList ?? `/admin/content?type=${encodeURIComponent(type.slug)}`,
      active: pluginList
        ? pathname === pluginList || pathname.startsWith(`${pluginList}/`)
        : pathname === "/admin/content" && typeParam === type.slug,
    };
  });
  /** On a plugin's list of a content type, Content shows where you are, not the plugin too. */
  const onTypeList = typeRows.some((row) => row.active);
  /** The site's address, read after mount so the server render and the first client render match. */
  const [host, setHost] = useState("");
  useEffect(() => setHost(window.location.host), []);
  /** One badge per plugin row: a plugin section's first page that declares one, or an Extensions page's own. */
  const badges = usePluginBadges([
    ...pluginSections.flatMap(
      (section) => section.items.find((item) => item.badgeUrl)?.badgeUrl ?? [],
    ),
    ...(extensions?.items.flatMap((item) => item.badgeUrl ?? []) ?? []),
  ]);
  /** Plugin pages filed under Extensions first, then managing and getting plugins last. */
  const extensionItems = [
    ...(extensions?.items.filter((item) => !EXTENSION_LABEL[item.to]) ?? []),
    ...(extensions?.items.filter((item) => EXTENSION_LABEL[item.to]) ?? []),
  ];

  return (
    <aside className="jf-sidebar" data-open={open}>
      <a className="jf-site" href="/" target="_blank" rel="noreferrer" title={t("shell.viewSite")}>
        {identity.logoUrl ? (
          <img className="jf-site__logo" src={identity.logoUrl} alt="" />
        ) : (
          <span className="jf-site__mark" aria-hidden="true">
            {(identity.siteTitle.trim()[0] ?? "J").toUpperCase()}
          </span>
        )}
        <span className="jf-site__text">
          <span className="jf-site__name">{identity.siteTitle}</span>
          {host ? <span className="jf-site__host">{host}</span> : null}
        </span>
      </a>

      <nav className="jf-nav" aria-label={t("shell.adminNavLabel")}>
        <NavRow
          to={ADMIN_DASHBOARD.to}
          icon={ADMIN_DASHBOARD.icon}
          label={t(ADMIN_DASHBOARD.key)}
          active={pathname === ADMIN_DASHBOARD.to}
        />

        {content && (
          <div className="jf-nav__group" role="group" aria-labelledby="jf-nav-content">
            <span className="jf-nav__heading" id="jf-nav-content">
              {t("shell.groups.content")}
            </span>
            {typeRows.map(({ type, to, active }) => (
              <NavRow
                key={type.slug}
                to={to}
                icon={type.slug === "page" || type.slug === "post" ? "file" : "box"}
                label={type.settings?.pluralLabel || type.label}
                active={active}
                trailing={counts ? String(counts[type.slug] ?? 0) : undefined}
              />
            ))}
            {content.items
              .filter((item) => !CONTENT_HIDDEN.has(item.to))
              .map((item) => (
                <NavRow
                  key={item.to}
                  to={item.to}
                  icon={item.icon}
                  label={navLabel(t, item, locale)}
                  active={isCurrent(item)}
                  signal={
                    item.to === "/admin/comments" && pendingComments > 0
                      ? t("shell.signals.commentsWaiting", { count: pendingComments })
                      : undefined
                  }
                />
              ))}
          </div>
        )}

        {(design || usersItem) && (
          <div className="jf-nav__group" role="group" aria-labelledby="jf-nav-site">
            <span className="jf-nav__heading" id="jf-nav-site">
              {t("shell.groups.site")}
            </span>
            {design && (
              <NavRow
                to={design.items[0]!.to}
                icon={design.icon}
                label={navLabel(t, design, locale)}
                active={isDomainActive(design, pathname)}
              />
            )}
            {usersItem && (
              <NavRow
                to={usersItem.to}
                icon={usersItem.icon}
                label={navLabel(t, usersItem, locale)}
                active={isCurrent(usersItem)}
              />
            )}
          </div>
        )}

        {(pluginSections.length > 0 || extensions) && (
          <div className="jf-nav__group" role="group" aria-labelledby="jf-nav-plugins">
            <span className="jf-nav__heading" id="jf-nav-plugins">
              {t("shell.groups.plugins")}
            </span>
            {pluginSections.map((section) => {
              const badgeUrl = section.items.find((item) => item.badgeUrl)?.badgeUrl;
              return (
                <NavRow
                  key={section.slug}
                  to={section.items[0]!.to}
                  icon={section.icon}
                  label={navLabel(t, section, locale)}
                  active={!onTypeList && isDomainActive(section, pathname)}
                  badge={badgeUrl ? badges[badgeUrl] : undefined}
                />
              );
            })}
            {extensionItems.map((item) => (
              <NavRow
                key={item.to}
                to={item.to}
                icon={item.icon}
                label={
                  EXTENSION_LABEL[item.to]
                    ? t(EXTENSION_LABEL[item.to]!)
                    : navLabel(t, item, locale)
                }
                active={isCurrent(item)}
                badge={item.badgeUrl ? badges[item.badgeUrl] : undefined}
              />
            ))}
          </div>
        )}
      </nav>

      <div className="jf-sidebar__footer">
        {settings.length > 0 && (
          <NavRow
            to={settings[0]!.items[0]!.to}
            icon="settings"
            label={t("nav.groups.settings")}
            active={settings.some((section) => isDomainActive(section, pathname))}
          />
        )}
        {platform && (
          <NavRow
            to={platform.items[0]!.to}
            icon={platform.icon}
            label={navLabel(t, platform, locale)}
            active={isDomainActive(platform, pathname)}
          />
        )}
        <Switch
          className="jf-sidebar__switch"
          label={t("shell.developerMode.label")}
          hint={t("shell.developerMode.hint")}
          hideHint
          checked={developerMode}
          onChange={setEnabled}
        />
        <UserMenu onLogout={onLogout} version={version} />
        <CollapseToggle
          menu="nav"
          className="jf-sidebar__collapse"
          collapseLabel={t("shell.collapseMenu")}
          expandLabel={t("shell.expandMenu")}
        />
      </div>
    </aside>
  );
}
