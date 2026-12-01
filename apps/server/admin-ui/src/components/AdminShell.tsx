import { Suspense, useEffect, useMemo, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Link, Navigate, NavLink } from "../admin-router";
import { adminBasePath } from "../admin-path";
import { ADMIN_UI_LOCALES, useT, type AdminUiLocale } from "../i18n/I18nProvider";
import {
  ADMIN_DASHBOARD,
  canAccessPath,
  filterDomainsByRole,
  filterDomainsForMode,
  findDomainForPath,
  groupSiblings,
  isDomainActive,
  navLabel,
  sidebarEntries,
  type NavDomain,
} from "../config/admin-nav";
import DomainSubnav from "./DomainSubnav";
import { useContentTypeMenu, usePluginMenu } from "./PluginMenuProvider";
import { useSession } from "./SessionProvider";
import { useNavAccess } from "./useNavAccess";
import { JustflowsLogo } from "./JustflowsLogo";
import { initialJson } from "../ssr-data";
import { AssistantProvider, useAssistant } from "./ai/AssistantProvider";
import { RouteFallback } from "./RouteFallback";
import { Icon, NavGlyph } from "./Icon";
import { ThemeSwitch } from "./ThemeSwitch";
import { Switch } from "./ui/Switch";
import { DeveloperModeProvider, useDeveloperMode } from "./DeveloperModeProvider";
import { CommandPalette } from "./CommandPalette";
import { MobileTabBar, type MobileTab } from "./MobileTabBar";

/** Sidebar entry that opens the assistant panel, for users with ai:use. */
function AssistantButton() {
  const { t } = useT();
  const { available, open } = useAssistant();
  if (!available) return null;
  return (
    <button type="button" className="jf-nav__link jf-nav__button" onClick={() => open()}>
      <NavGlyph icon="sparkles" />
      {t("ai.assistant.title")}
    </button>
  );
}

/** Whether the shortcut is ⌘K (Apple keyboards) or Ctrl+K, for the hint on the search button. */
function usesCommandKey(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

/** The ⌘K palette, inside the assistant provider so it can offer "Ask the assistant". */
function PaletteHost({ open, onClose, domains }: { open: boolean; onClose: () => void; domains: NavDomain[] }) {
  const { available, open: openAssistant } = useAssistant();
  const contentTypes = useContentTypeMenu();
  const { actions } = usePluginMenu();
  const { canOpen } = useNavAccess();
  const pluginActions = useMemo(() => actions.filter((action) => canOpen(action.path)), [actions, canOpen]);
  return (
    <CommandPalette
      open={open}
      onClose={onClose}
      domains={domains}
      contentTypes={contentTypes}
      pluginActions={pluginActions}
      assistant={available ? () => openAssistant() : undefined}
    />
  );
}

/** Sidebar switch for Developer mode: shows or hides the technical screens. */
function DeveloperModeSwitch() {
  const { t } = useT();
  const { enabled, setEnabled } = useDeveloperMode();
  return (
    <Switch
      className="jf-sidebar__switch"
      label={t("shell.developerMode.label")}
      hint={t("shell.developerMode.hint")}
      hideHint
      checked={enabled}
      onChange={setEnabled}
    />
  );
}

export default function AdminShell() {
  return (
    <DeveloperModeProvider>
      <AdminShellLayout />
    </DeveloperModeProvider>
  );
}

function AdminShellLayout() {
  const { pathname } = useLocation();
  const { enabled: developerMode } = useDeveloperMode();
  const { t, locale, setLocale } = useT();
  const [navOpen, setNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [commandKey, setCommandKey] = useState(false);
  const [version, setVersion] = useState(
    () => initialJson<{ version?: string }>("/api/updates")?.version ?? "",
  );
  const { session } = useSession();
  // Domains carry the pages of whichever plugins are installed right now, cut
  // down to the ones this role won't hit a 403 opening.
  const { domains: allDomains } = usePluginMenu();
  const { role, audience } = useNavAccess();
  const domains = useMemo(() => filterDomainsByRole(allDomains, role, audience), [allDomains, role, audience]);
  /** What the menu shows: technical screens only in Developer mode, plus the page the user is on. */
  const visibleDomains = useMemo(
    () => filterDomainsForMode(domains, developerMode, pathname),
    [domains, developerMode, pathname],
  );
  const activeDomain = findDomainForPath(pathname, visibleDomains);
  const activeGroup = activeDomain ? groupSiblings(activeDomain, visibleDomains) : [];
  /** Phone tabs: Home, Content, Create (search with its create actions), Plugins, and the full menu. */
  const mobileTabs = useMemo<MobileTab[]>(() => {
    const section = (slug: string) => visibleDomains.find((domain) => domain.slug === slug);
    const tabs: MobileTab[] = [
      { key: "home", label: t(ADMIN_DASHBOARD.key), icon: ADMIN_DASHBOARD.icon, to: ADMIN_DASHBOARD.to, active: !activeDomain },
    ];
    const content = section("content");
    if (content) tabs.push({ key: "content", label: navLabel(t, content, locale), icon: content.icon, to: content.items[0]!.to, active: activeDomain === content });
    tabs.push({ key: "create", label: t("shell.create"), icon: "plus", onSelect: () => setPaletteOpen(true) });
    const plugins = section("extensions");
    if (plugins) tabs.push({ key: "plugins", label: navLabel(t, plugins, locale), icon: plugins.icon, to: plugins.items[0]!.to, active: activeDomain === plugins });
    tabs.push({ key: "more", label: t("shell.more"), icon: "menu", onSelect: () => setNavOpen(true), expanded: navOpen });
    return tabs;
  }, [activeDomain, locale, navOpen, t, visibleDomains]);
  // A role's own capabilities can only be known once /api/auth/me resolves —
  // usually already true from SSR. Never bounce on that first, unresolved
  // render; only once we actually know the role lacks access.
  const canOpenCurrentPage = role === null || canAccessPath(role, pathname, audience);

  /** ⌘K / Ctrl+K opens search from anywhere in the admin. */
  useEffect(() => {
    setCommandKey(usesCommandKey());
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => setNavOpen(false), [pathname]);

  useEffect(() => {
    fetch("/api/updates")
      .then((r) => r.json())
      .then((data: { version?: string }) => {
        if (data.version) setVersion(data.version);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    // A full load of the hidden staff sign-in page; the public /login is for
    // members only once the admin path has been moved.
    window.location.assign(`${adminBasePath()}/login`);
  }

  // Reached by a direct URL, a bookmark, or a link this role's own nav no
  // longer shows — bounce to the dashboard rather than mount a page that
  // would just fail its first fetch. Server-side authorization is what
  // actually protects the data either way.
  if (!canOpenCurrentPage) {
    const currentDomain = findDomainForPath(pathname, allDomains);
    const securityLanding = currentDomain?.slug === "security"
      ? domains.find((domain) => domain.slug === "security")?.items[0]?.to
      : undefined;
    return <Navigate to={securityLanding ?? "/admin"} replace />;
  }

  return (
    <AssistantProvider>
    <div className="jf-app">
      <button
        type="button"
        className="jf-scrim"
        data-open={navOpen}
        aria-label={t("shell.closeNavigation")}
        onClick={() => setNavOpen(false)}
      />

      <aside className="jf-sidebar" data-open={navOpen}>
        <div className="jf-brand">
          <JustflowsLogo />
          <span className="jf-brand__name">Justflows</span>
        </div>

        <button type="button" className="jf-navsearch" onClick={() => setPaletteOpen(true)} aria-haspopup="dialog">
          <NavGlyph icon="search" className="jf-navsearch__icon" />
          <span className="jf-navsearch__label">{t("palette.open")}</span>
          <kbd className="jf-navsearch__kbd">{commandKey ? t("palette.shortcutMac") : t("palette.shortcut")}</kbd>
        </button>

        <nav className="jf-nav" aria-label={t("shell.adminNavLabel")}>
          <NavLink to={ADMIN_DASHBOARD.to} end={ADMIN_DASHBOARD.end} className="jf-nav__link">
            <NavGlyph icon={ADMIN_DASHBOARD.icon} />
            {t(ADMIN_DASHBOARD.key)}
          </NavLink>

          {sidebarEntries(visibleDomains).map((entry) =>
            entry.kind === "domain" ? (
              <Link
                key={entry.domain.key}
                to={entry.domain.items[0].to}
                className="jf-nav__link"
                aria-current={isDomainActive(entry.domain, pathname) ? "page" : undefined}
              >
                <NavGlyph icon={entry.domain.icon} />
                {navLabel(t, entry.domain, locale)}
              </Link>
            ) : (
              <Link
                key={`group:${entry.group}`}
                to={entry.domains[0].items[0].to}
                className="jf-nav__link"
                aria-current={entry.domains.some((domain) => isDomainActive(domain, pathname)) ? "page" : undefined}
              >
                <NavGlyph icon="settings" />
                {t(`nav.groups.${entry.group}`)}
              </Link>
            ),
          )}
          <AssistantButton />
        </nav>

        <div className="jf-sidebar__footer">
          <label className="jf-sidebar__label" htmlFor="jf-ui-locale">
            {t("languages.uiLanguage")}
          </label>
          <select
            id="jf-ui-locale"
            className="jf-sidebar__select"
            value={locale}
            onChange={(e) => setLocale(e.target.value as AdminUiLocale)}
          >
            {ADMIN_UI_LOCALES.map((code) => (
              <option key={code} value={code}>
                {code.toUpperCase()}
              </option>
            ))}
          </select>
          <DeveloperModeSwitch />
          <div className="jf-sidebar__row">
            <button type="button" className="jf-sidebar__signout" onClick={logout}>
              {t("common.signOut")}
            </button>
            <ThemeSwitch />
          </div>
          <div className="jf-sidebar__version">
            {version ? `Justflows v${version}` : "Justflows"}
          </div>
        </div>
      </aside>

      <main className="jf-main">
        {/* Mobile-only bar: the sidebar is a drawer below 900px, so every
            page needs a way to open it. */}
        <div className="jf-mobilebar">
          <button
            type="button"
            className="jf-navtoggle"
            onClick={() => setNavOpen(true)}
            aria-label={t("shell.openNavigation")}
            aria-expanded={navOpen}
          >
            <Icon name="menu" />
          </button>
          <JustflowsLogo />
          <span className="jf-brand__name">Justflows</span>
        </div>

        {session?.passkeyEnrollmentRequired && !pathname.endsWith("/users/me") ? (
          <div className="jf-banner jf-banner--warn" role="status">
            <span className="jf-banner__icon" aria-hidden="true">!</span>
            <div>
              <div className="jf-banner__title">{t("security.account.passkeys.requiredTitle")}</div>
              <div className="jf-banner__sub">
                {t("security.account.passkeys.required")}{" "}
                <Link to="/admin/users/me?enrol=passkey">{t("security.account.passkeys.add")}</Link>
              </div>
            </div>
          </div>
        ) : null}
        {session?.mfaEnrollmentRequired && !session.passkeyEnrollmentRequired && !pathname.endsWith("/users/me") ? (
          <div className="jf-banner jf-banner--warn" role="status">
            <span className="jf-banner__icon" aria-hidden="true">!</span>
            <div>
              <div className="jf-banner__title">{t("security.account.mfaRequired.title")}</div>
              <div className="jf-banner__sub">
                {t("security.account.mfaRequired.body")}{" "}
                <Link to="/admin/users/me">{t("security.account.mfaRequired.action")}</Link>
              </div>
            </div>
          </div>
        ) : null}
        {/* One page is already the sidebar item — don't repeat it as a top bar. */}
        {activeDomain && (activeDomain.items.length > 1 || activeGroup.length > 1) && (
          <DomainSubnav domain={activeDomain} group={activeGroup} />
        )}
        {/* The shell stays on screen while the next page's chunk loads. */}
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </main>
      <MobileTabBar tabs={mobileTabs} />
      <PaletteHost open={paletteOpen} onClose={() => setPaletteOpen(false)} domains={domains} />
    </div>
    </AssistantProvider>
  );
}
