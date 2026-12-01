// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useT } from "../i18n/I18nProvider";
import { ADMIN_THEMES, applyAdminTheme, readAdminTheme, type AdminTheme } from "../lib/admin-theme";
import type { IconName } from "./Icon";
import { SegmentedControl } from "./ui/SegmentedControl";

const THEME_ICON: Record<AdminTheme, IconName> = { system: "monitor", light: "sun", dark: "moon" };

/** System / Light / Dark choice for the admin itself, shown in the sidebar footer. */
export function ThemeSwitch() {
  const { t } = useT();
  /** Starts on "system" like the server render, then reads the cookie, so hydration matches. */
  const [theme, setTheme] = useState<AdminTheme>("system");
  useEffect(() => setTheme(readAdminTheme()), []);

  return (
    <SegmentedControl
      label={t("shell.theme.label")}
      value={theme}
      options={ADMIN_THEMES.map((option) => ({ value: option, label: t(`shell.theme.${option}`), icon: THEME_ICON[option] }))}
      onChange={(next) => {
        setTheme(next);
        applyAdminTheme(next);
      }}
    />
  );
}
