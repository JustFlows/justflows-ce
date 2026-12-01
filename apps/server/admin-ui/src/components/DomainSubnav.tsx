import { useLocation } from "react-router-dom";
import { Link, NavLink } from "../admin-router";
import { internalAdminPath } from "../admin-path";
import { useT } from "../i18n/I18nProvider";
import { navLabel, type NavDomain } from "../config/admin-nav";
import { NavGlyph } from "./Icon";

type Props = {
  domain: NavDomain;
  /** Sections sharing the sidebar entry with `domain` (Settings), shown as a first row of tabs. */
  group?: NavDomain[];
};

/** A grouped section's tab label: the General section is named for its role in the group. */
function groupTabLabel(t: (key: string) => string, section: NavDomain, locale: string): string {
  return section.group && section.slug === "system" ? t(`nav.groups.${section.group}General`) : navLabel(t, section, locale);
}

export default function DomainSubnav({ domain, group = [] }: Props) {
  const { t, locale } = useT();
  const pathname = internalAdminPath(useLocation().pathname);
  const opens = (to: string) => pathname === to || pathname.startsWith(`${to}/`);
  /** A tab is not also active while a more specific tab under it is (Users vs Users → Your account). */
  const exact = (to: string) => domain.items.some((other) => other.to !== to && other.to.startsWith(`${to}/`) && opens(other.to));

  const label = group.length > 1 ? groupTabLabel(t, domain, locale) : navLabel(t, domain, locale);
  return (
    <>
    {group.length > 1 ? (
      <nav className="jf-domainnav jf-domainnav--groups" aria-label={t(`nav.groups.${domain.group}`)}>
        {group.map((section) => (
          <Link
            key={section.key}
            to={section.items[0].to}
            className="jf-domainnav__link"
            aria-current={section.key === domain.key ? "page" : undefined}
          >
            <NavGlyph icon={section.icon} className="jf-domainnav__icon" />
            {groupTabLabel(t, section, locale)}
          </Link>
        ))}
      </nav>
    ) : null}
    {domain.items.length > 1 ? (
    <nav className="jf-domainnav" aria-label={label}>
      {domain.items.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end || exact(item.to)} className="jf-domainnav__link">
          <NavGlyph icon={item.icon} className="jf-domainnav__icon" />
          {navLabel(t, item, locale)}
        </NavLink>
      ))}
    </nav>
    ) : null}
    </>
  );
}
