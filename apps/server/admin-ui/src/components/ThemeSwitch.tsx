// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useT } from "../i18n/I18nProvider";
import { ADMIN_THEMES, applyAdminTheme, readAdminTheme, type AdminTheme } from "../lib/admin-theme";
import { Icon, type IconName } from "./Icon";

const THEME_ICON: Record<AdminTheme, IconName> = { system: "monitor", light: "sun", dark: "moon" };

/** System / Light / Dark choice for the admin itself, shown in the sidebar footer. */
export function ThemeSwitch() {
  const { t } = useT();
  /** Starts on "system" like the server render, then reads the cookie, so hydration matches. */
  const [theme, setTheme] = useState<AdminTheme>("system");
  useEffect(() => setTheme(readAdminTheme()), []);

  function choose(next: AdminTheme) {
    setTheme(next);
    applyAdminTheme(next);
  }

  return (
    <div className="jf-themeswitch" role="radiogroup" aria-label={t("shell.theme.label")}>
      {ADMIN_THEMES.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={theme === option}
          title={t(`shell.theme.${option}`)}
          className="jf-themeswitch__option"
          onClick={() => choose(option)}
        >
          <Icon name={THEME_ICON[option]} size={15} />
          <span className="jf-sr-only">{t(`shell.theme.${option}`)}</span>
        </button>
      ))}
    </div>
  );
}
