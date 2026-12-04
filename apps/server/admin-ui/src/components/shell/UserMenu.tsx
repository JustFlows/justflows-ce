// SPDX-License-Identifier: MIT
import { Link } from "../../admin-router";
import { HELP_LINKS } from "../../config/help-links";
import { ADMIN_UI_LOCALES, useT, type AdminUiLocale } from "../../i18n/I18nProvider";
import { NavGlyph } from "../Icon";
import { useOptionalSession } from "../SessionProvider";
import { ThemeSwitch } from "../ThemeSwitch";
import { Popover } from "../ui/Popover";

/** Two letters for the avatar, from the part of the email before the @. */
export function initialsOf(email: string): string {
  const name = email.split("@")[0] ?? "";
  const parts = name.split(/[._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0]![0]}${parts[1]![0]}` : name.slice(0, 2);
  return letters.toUpperCase() || "?";
}

/**
 * The signed-in user at the foot of the sidebar. Opening it shows their
 * account, the admin language, light or dark, help, and signing out.
 */
export function UserMenu({ onLogout, version }: { onLogout: () => void; version: string }) {
  const { t, locale, setLocale } = useT();
  const session = useOptionalSession();
  if (!session) return null;
  const roleKey = `settings.membership.roles.${session.role}`;
  const roleLabel = t(roleKey) === roleKey ? session.role : t(roleKey);

  return (
    <Popover
      className="jf-usermenu"
      panelClassName="jf-usermenu__panel"
      triggerLabel={t("shell.userMenu")}
      trigger={
        <>
          <span className="jf-usermenu__avatar" aria-hidden="true">
            {initialsOf(session.email)}
          </span>
          <span className="jf-usermenu__who">
            <span className="jf-usermenu__email">{session.email}</span>
            <span className="jf-usermenu__role">{roleLabel}</span>
          </span>
        </>
      }
    >
      <Link to="/admin/settings/account" className="jf-usermenu__row">
        <NavGlyph icon="user" className="jf-usermenu__icon" />
        {t("shell.account")}
      </Link>
      <label className="jf-usermenu__field" htmlFor="jf-ui-locale">
        <span>{t("languages.uiLanguage")}</span>
        <select id="jf-ui-locale" className="jf-input jf-input--sm" value={locale} onChange={(e) => setLocale(e.target.value as AdminUiLocale)}>
          {ADMIN_UI_LOCALES.map((code) => (
            <option key={code} value={code}>
              {code.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      <div className="jf-usermenu__field">
        <span>{t("shell.theme.label")}</span>
        <ThemeSwitch />
      </div>
      <div className="jf-usermenu__group" role="group" aria-labelledby="jf-usermenu-help">
        <span className="jf-usermenu__heading" id="jf-usermenu-help">
          {t("shell.help.title")}
        </span>
        {HELP_LINKS.map((link) => (
          <a key={link.id} className="jf-usermenu__row" href={link.href} target="_blank" rel="noopener noreferrer">
            <NavGlyph icon={link.icon} className="jf-usermenu__icon" />
            {t(link.labelKey)}
            <span className="jf-sr-only"> {t("shell.opensNewTab")}</span>
          </a>
        ))}
      </div>
      <button type="button" className="jf-usermenu__row" onClick={onLogout}>
        <NavGlyph icon="logout" className="jf-usermenu__icon" />
        {t("common.signOut")}
      </button>
      <p className="jf-usermenu__version">{version ? `Justflows v${version}` : "Justflows"}</p>
    </Popover>
  );
}
