// SPDX-License-Identifier: MIT
import { Link } from "../admin-router";
import { useT } from "../i18n/I18nProvider";
import { NavGlyph } from "./Icon";

/** One tab: a page link, or a button that opens something (search, the full menu). */
export type MobileTab =
  | { key: string; label: string; icon: string; to: string; active: boolean }
  | { key: string; label: string; icon: string; onSelect: () => void; expanded?: boolean };

/**
 * Bottom bar on phones: the few places people go most, one thumb away.
 * Hidden above the drawer breakpoint, where the sidebar is always visible.
 */
export function MobileTabBar({ tabs }: { tabs: MobileTab[] }) {
  const { t } = useT();
  return (
    <nav className="jf-tabbar" aria-label={t("shell.tabBar")}>
      {tabs.map((tab) =>
        "to" in tab ? (
          <Link key={tab.key} to={tab.to} className="jf-tabbar__tab" aria-current={tab.active ? "page" : undefined}>
            <NavGlyph icon={tab.icon} className="jf-tabbar__icon" />
            <span className="jf-tabbar__label">{tab.label}</span>
          </Link>
        ) : (
          <button
            key={tab.key}
            type="button"
            className="jf-tabbar__tab"
            onClick={tab.onSelect}
            aria-expanded={tab.expanded}
          >
            <NavGlyph icon={tab.icon} className="jf-tabbar__icon" />
            <span className="jf-tabbar__label">{tab.label}</span>
          </button>
        ),
      )}
    </nav>
  );
}
