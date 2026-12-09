// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import type { ContentTypeSettings } from "@justflows/content";
import { useT } from "../i18n/I18nProvider";
import { SegmentedControl } from "./ui/SegmentedControl";
import type { SiteLanguage } from "./entry/entry-data";

type LocaleLabels = ContentTypeSettings["localeLabels"];

/**
 * The names visitors read for a content type in each site language, such as
 * the section titles of llms.txt. The type's label stays the name staff see
 * in the admin. Shown only when the site has more than one language.
 */
export default function ContentTypeLocaleNames({
  languages,
  typeLabel,
  pluralLabel,
  value = {},
  onChange,
}: {
  languages: SiteLanguage[];
  typeLabel: string;
  pluralLabel: string;
  value?: LocaleLabels;
  onChange: (next: LocaleLabels) => void;
}) {
  const { t } = useT();
  const [locale, setLocale] = useState(languages.find((language) => language.isDefault)?.code ?? languages[0]?.code ?? "");

  useEffect(() => {
    if (!languages.some((language) => language.code === locale)) {
      setLocale(languages.find((language) => language.isDefault)?.code ?? languages[0]?.code ?? "");
    }
  }, [languages, locale]);

  if (languages.length < 2 || !locale) return null;
  const current = value[locale] ?? { label: "", pluralLabel: "" };

  /** An emptied language is dropped, so it follows the type's own names again. */
  function set(patch: Partial<{ label: string; pluralLabel: string }>) {
    const nextNames = { ...current, ...patch };
    const next = { ...value };
    if (!nextNames.label && !nextNames.pluralLabel) delete next[locale];
    else next[locale] = { label: nextNames.label ?? "", pluralLabel: nextNames.pluralLabel ?? "" };
    onChange(next);
  }

  const chosen = languages.find((language) => language.code === locale);
  return (
    <div className="jf-field" role="group" aria-labelledby="ct-locale-names">
      <span id="ct-locale-names" className="jf-field__label">
        {t("contentTypes.localeNames")}
      </span>
      <span className="jf-field__hint">{t("contentTypes.localeNamesHint")}</span>
      <SegmentedControl
        className="jf-segmented--locales"
        value={locale}
        options={languages.map((language) => {
          const names = value[language.code];
          return {
            value: language.code,
            label: language.code,
            title: language.nativeName || language.code,
            dot: names && (names.label || names.pluralLabel) ? t("contentTypes.localeHasNames") : undefined,
          };
        })}
        onChange={setLocale}
        label={t("contentTypes.localeNames")}
      />
      <div className="jf-stack">
        <p className="jf-locale-names__current">
          <span lang={locale}>{chosen?.nativeName || locale}</span>
          {chosen?.isDefault ? ` · ${t("contentTypes.localeDefault")}` : null}
        </p>
        <div className="jf-field">
          <label className="jf-field__label" htmlFor="ct-locale-label">
            {t("contentTypes.localeLabel")}
          </label>
          <input
            id="ct-locale-label"
            className="jf-input"
            maxLength={255}
            lang={locale}
            placeholder={typeLabel}
            value={current.label}
            onChange={(e) => set({ label: e.target.value })}
          />
        </div>
        <div className="jf-field">
          <label className="jf-field__label" htmlFor="ct-locale-plural">
            {t("contentTypes.localePluralLabel")}
          </label>
          <input
            id="ct-locale-plural"
            className="jf-input"
            maxLength={255}
            lang={locale}
            placeholder={current.label ? "" : pluralLabel || typeLabel}
            value={current.pluralLabel}
            onChange={(e) => set({ pluralLabel: e.target.value })}
          />
        </div>
      </div>
    </div>
  );
}
