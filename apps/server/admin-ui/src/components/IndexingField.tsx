// SPDX-License-Identifier: MIT
import { useT } from "../i18n/I18nProvider";

type Indexing = "index" | "noindex";

/**
 * An entry's "Search engine indexing": follow its content type (`null`), or
 * choose Index or Don't index for this entry only, like the cache field beside it.
 */
export default function IndexingField({ id, value, typeDefault, disabled, onChange }: { id: string; value: Indexing | null; typeDefault: Indexing; disabled: boolean; onChange: (value: Indexing | null) => void }) {
  const { t } = useT();
  return <div className="jf-field">
    <label className="jf-field__label" htmlFor={id}>{t("contentTypes.settingsLabels.indexing")}</label>
    <select id={id} className="jf-input" value={value ?? "inherit"} disabled={disabled} onChange={e => onChange(e.target.value === "index" || e.target.value === "noindex" ? e.target.value : null)}>
      <option value="inherit">{`${t("contentTypes.indexingInheritType")} (${t(`contentTypes.indexingModes.${typeDefault}`)})`}</option>
      <option value="index">{t("contentTypes.indexingModes.index")}</option>
      <option value="noindex">{t("contentTypes.indexingModes.noindex")}</option>
    </select>
    <span className="jf-field__hint">{t("contentTypes.indexingPostHint")}</span>
  </div>;
}
