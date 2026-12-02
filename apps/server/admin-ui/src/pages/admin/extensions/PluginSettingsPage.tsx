import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { NavGlyph } from "../../../components/Icon";
import { Link, Navigate } from "../../../admin-router";
import { usePluginMenuItems } from "@components/PluginMenuProvider";
import { useSessionRole } from "@components/SessionProvider";
import { initialJson } from "../../../ssr-data";
import { useT } from "../../../i18n/I18nProvider";
import { pluginSettingFieldId } from "../../../config/settings-registry";

interface SettingField {
  type: "string" | "number" | "boolean" | "text" | "select";
  label: string;
  description?: string;
  default?: unknown;
  localized?: boolean;
  /** Filled in by the server for `select`, including host lists such as time zones and countries. */
  options?: Array<{ value: string; label: string }>;
}

interface SiteLanguage {
  code: string;
  nativeName: string;
  isDefault?: boolean;
}

interface PluginSettingsPayload {
  schema?: Record<string, SettingField>;
  values?: Record<string, unknown>;
  languages?: SiteLanguage[];
  error?: string;
}

function localeValue(value: unknown, locale: string): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const entry = (value as Record<string, unknown>)[locale];
    return typeof entry === "string" ? entry : "";
  }
  return "";
}

function asSettingsSchema(value: unknown): Record<string, SettingField> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, SettingField>;
}

export default function PluginSettingsPage() {
  const { id } = useParams<{ id: string }>();
  // Reading and saving plugin settings are both administrator-only on the
  // server, unlike the plugin list itself (administrator + editor).
  const role = useSessionRole();
  const { t } = useT();
  const canManage = role === "administrator";
  // The plugin's own pages under `settings/` (adminApp routes it lists in admin.menu).
  const menuItems = usePluginMenuItems();
  const subPages = useMemo(
    () => menuItems.filter((item) => item.pluginId === id && item.path.startsWith(`/admin/plugins/${id}/settings/`)),
    [menuItems, id],
  );
  const prefetched = id ? initialJson<PluginSettingsPayload>(`/api/plugins/${id}/settings`) : undefined;
  const prefetchedSchema = asSettingsSchema(prefetched?.schema);
  const [schema, setSchema] = useState<Record<string, SettingField>>(prefetchedSchema ?? {});
  const [values, setValues] = useState<Record<string, unknown>>(prefetched?.values ?? {});
  const [languages, setLanguages] = useState<SiteLanguage[]>(prefetched?.languages ?? []);
  const [locale, setLocale] = useState("en-US");
  const [loading, setLoading] = useState(!prefetchedSchema);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  function applyPayload(data: PluginSettingsPayload): void {
    if (data.error) throw new Error(data.error);
    const nextSchema = asSettingsSchema(data.schema);
    if (!nextSchema) {
      throw new Error(t("pluginSettings.loadFailed"));
    }
    const langs = data.languages ?? [];
    setSchema(nextSchema);
    setValues(data.values ?? {});
    setLanguages(langs);
    setLocale((current) => langs.find((lang) => lang.isDefault)?.code ?? langs[0]?.code ?? current);
    setError("");
  }

  useEffect(() => {
    if (!id || !canManage) return;
    fetch(`/api/plugins/${id}/settings`)
      .then(async (r) => {
        const data = (await r.json()) as PluginSettingsPayload;
        if (!r.ok) throw new Error(data.error ?? t("pluginSettings.fetchFailed"));
        applyPayload(data);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [id, canManage]);

  const localizedEntries = useMemo(
    () => Object.entries(schema).filter(([, field]) => field.localized),
    [schema],
  );
  const globalEntries = useMemo(
    () => Object.entries(schema).filter(([, field]) => !field.localized),
    [schema],
  );

  function setLocalized(key: string, next: string) {
    setValues((current) => {
      const previous = current[key];
      const map =
        previous && typeof previous === "object" && !Array.isArray(previous)
          ? { ...(previous as Record<string, string>) }
          : {};
      map[locale] = next;
      return { ...current, [key]: map };
    });
  }

  async function save() {
    if (!id) return;
    setError("");
    setSaved(false);
    try {
      const res = await fetch(`/api/plugins/${id}/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      });
      const next = await res.json() as PluginSettingsPayload;
      if (!res.ok) {
        setError(next.error ?? t("pluginSettings.saveFailed"));
        return;
      }
      if (asSettingsSchema(next.schema)) {
        applyPayload(next);
      } else {
        const refreshed = await fetch(`/api/plugins/${id}/settings`);
        const data = (await refreshed.json()) as PluginSettingsPayload;
        if (!refreshed.ok) throw new Error(data.error ?? t("pluginSettings.reloadFailed"));
        applyPayload(data);
      }
      setSaved(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function renderField(key: string, field: SettingField, localized: boolean) {
    const value = localized ? localeValue(values[key], locale) : values[key];
    const fieldKey = `${key}-${localized ? locale : "global"}`;
    /** Settings search links to `…/settings#<id>` to open the page at this field. */
    const fieldId = pluginSettingFieldId(key);
    /** Same check row as the core settings pages: box first, label and hint beside it. */
    if (field.type === "boolean") {
      return (
        <label key={fieldKey} className="jf-checkrow jf-checkrow--stacked">
          <input
            type="checkbox"
            id={fieldId}
            checked={Boolean(value)}
            onChange={(e) =>
              localized
                ? setLocalized(key, e.target.checked ? "true" : "")
                : setValues((v) => ({ ...v, [key]: e.target.checked }))
            }
          />
          <span>
            {field.label}
            {field.description && <span className="jf-checkrow__meta">{field.description}</span>}
          </span>
        </label>
      );
    }
    return (
      <label key={fieldKey} className="jf-field">
        <span className="jf-field__label">{field.label}</span>
        {field.type === "select" && !localized ? (
          <select
            id={fieldId}
            className="jf-input"
            value={String(value ?? "")}
            onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
          >
            {!(field.options ?? []).some((option) => option.value === String(value ?? "")) && (
              <option value={String(value ?? "")}>{String(value ?? "")}</option>
            )}
            {(field.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : field.type === "text" ? (
          <textarea
            id={fieldId}
            className="jf-input"
            rows={4}
            value={String(value ?? "")}
            onChange={(e) =>
              localized
                ? setLocalized(key, e.target.value)
                : setValues((v) => ({ ...v, [key]: e.target.value }))
            }
          />
        ) : (
          <input
            id={fieldId}
            className="jf-input"
            type={field.type === "number" ? "number" : "text"}
            value={String(value ?? "")}
            onChange={(e) => {
              if (localized) {
                setLocalized(key, e.target.value);
                return;
              }
              setValues((v) => ({
                ...v,
                [key]: field.type === "number" ? Number(e.target.value) : e.target.value,
              }));
            }}
          />
        )}
        {field.description && <span className="jf-field__hint">{field.description}</span>}
      </label>
    );
  }

  // Reachable by a direct URL even though the plugin list no longer links
  // here for a non-administrator — bounce rather than render a form that
  // would just fail its fetch.
  if (role !== null && !canManage) {
    return <Navigate to="/admin/plugins" replace />;
  }

  return (
    <div className="jf-page">
      <header className="jf-pagehead">
        <div className="jf-pagehead__text">
          <h1>{t("pluginSettings.title")}</h1>
          <p><code className="jf-code">{id}</code></p>
        </div>
        <Link to="/admin/plugins" className="jf-btn jf-btn--ghost">{t("common.back")}</Link>
      </header>

      {subPages.length > 0 && (
        <div className="jf-card">
          <div className="jf-card__head">
            <h2 className="jf-card__title">{t("pluginSettings.morePages")}</h2>
          </div>
          <div className="jf-card__body">
            <div className="jf-tiles">
              {subPages.map((page) => (
                <Link key={page.path} to={page.path} className="jf-tile">
                  <NavGlyph icon={page.icon} className="jf-tile__icon" />
                  <div className="jf-tile__label">
                    {page.labelKey && t(page.labelKey) !== page.labelKey ? t(page.labelKey) : page.label}
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="jf-card"><div className="jf-card__body">{t("common.loading")}</div></div>
      ) : error ? (
        <div className="jf-card">
          <div className="jf-alert jf-alert--error" role="alert">{error}</div>
        </div>
      ) : Object.keys(schema).length === 0 ? (
        <div className="jf-card">
          <div className="jf-empty">
            <span className="jf-empty__title">{t("pluginSettings.emptyTitle")}</span>
            <p>{t("pluginSettings.emptyDesc")}</p>
          </div>
        </div>
      ) : (
        <div className="jf-stack">
          {error && <div className="jf-alert jf-alert--error" role="alert">{error}</div>}
          {saved && <div className="jf-alert jf-alert--success">{t("common.saved")}</div>}

          {localizedEntries.length > 0 && (
            <div className="jf-card">
              <div className="jf-card__head">
                <h2 className="jf-card__title">{t("pluginSettings.perLanguage")}</h2>
              </div>
              <div className="jf-card__body jf-stack">
                {languages.length > 1 && (
                  <div className="jf-tabs" role="tablist">
                    {languages.map((lang) => (
                      <button
                        key={lang.code}
                        type="button"
                        role="tab"
                        className="jf-tab"
                        aria-selected={locale === lang.code}
                        onClick={() => setLocale(lang.code)}
                      >
                        {lang.nativeName}
                        {lang.isDefault ? ` · ${t("common.default")}` : ""}
                      </button>
                    ))}
                  </div>
                )}
                {localizedEntries.map(([key, field]) => renderField(key, field, true))}
              </div>
            </div>
          )}

          {globalEntries.length > 0 && (
            <div className="jf-card">
              <div className="jf-card__head">
                <h2 className="jf-card__title">{localizedEntries.length > 0 ? t("pluginSettings.allLanguages") : t("pluginSettings.settingsHeading")}</h2>
              </div>
              <div className="jf-card__body jf-stack">
                {globalEntries.map(([key, field]) => renderField(key, field, false))}
              </div>
            </div>
          )}

          <div className="jf-row">
            <button className="jf-btn jf-btn--primary" onClick={() => void save()}>{t("pluginSettings.saveButton")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
