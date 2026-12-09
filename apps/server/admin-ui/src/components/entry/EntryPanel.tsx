// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "../../admin-router";
import CacheControlField from "../CacheControlField";
import IndexingField from "../IndexingField";
import ContentTermsPanel, { type ContentTermsPanelHandle } from "../ContentTermsPanel";
import ContentVisibilityPanel from "../ContentVisibilityPanel";
import { useDeveloperMode } from "../DeveloperModeProvider";
import { usePluginMenuItems } from "../PluginMenuProvider";
import { useOptionalSession } from "../SessionProvider";
import { Disclosure } from "../ui/Disclosure";
import { contentListPath } from "../../config/admin-nav";
import { useT } from "../../i18n/I18nProvider";
import { entryPublicPath, useActiveLanguages, useEditorPanels, useSitePages, useTranslations, type ContentTypeInfo } from "./entry-data";
import { EntryEditorPanels, PluginEditor, usePluginEditors } from "./EntryPluginSections";
import { Tabs } from "../ui/Tabs";
import { EntryPublishing } from "./EntryPublishing";
import { TypeFieldInput } from "./TypeFieldInput";
import type { EntryDraft, EntryItem } from "./useEntryDraft";

/**
 * Everything about an entry except its body, as collapsible sections: title
 * and address, the type's fields, publishing, translations, categories and
 * tags, who can see it, what plugins add, discussion, and Advanced. The block
 * editor shows it when no block is selected; field-only types show it as
 * their whole editor. Every change goes through the shared draft, so it saves
 * and publishes with the rest of the entry.
 */
export function EntryPanel({
  draft,
  item,
  type,
  jsonPanel,
  hint,
}: {
  draft: EntryDraft;
  item: EntryItem;
  type: ContentTypeInfo | null;
  /** The raw block JSON editor, shown under Advanced in Developer mode. */
  jsonPanel?: ReactNode;
  /** A line at the top, such as how to get from a block back to these settings. */
  hint?: string;
}) {
  const { t } = useT();
  const navigate = useNavigate();
  const role = useOptionalSession()?.role ?? null;
  const { enabled: developerMode } = useDeveloperMode();
  const menuItems = usePluginMenuItems();
  const { languages, defaultLocale } = useActiveLanguages();
  const translations = useTranslations(item.translationGroupId ?? item.id);
  const sitePages = useSitePages();
  const editorPanels = useEditorPanels();
  const termsRef = useRef<ContentTermsPanelHandle | null>(null);
  const [translating, setTranslating] = useState(false);
  /**
   * Plugin screens that edit this type (product data, say) get their own tab,
   * opened first: for such entries that data is the main thing to edit.
   */
  const pluginEditors = usePluginEditors(item.type);
  const [tab, setTab] = useState<string | null>(null);
  const activeTab = tab ?? (pluginEditors.length > 0 ? "plugin:0" : "settings");
  const { update, registerSideSave, setSideDirty, setError } = draft;

  const settings = type?.settings ?? {};
  const itemLocale = item.locale ?? defaultLocale;
  const publicHref = entryPublicPath(itemLocale, item.slug ?? "", defaultLocale);
  const language = languages.find((entry) => entry.code === itemLocale);
  /** Panels for entries kept out of search engines skip `indexableOnly` ones (SEO fields, say). */
  const visiblePanels = editorPanels.filter((panel) => !panel.indexableOnly || settings.seo !== false);
  const patchField = useCallback(
    (key: string, value: unknown) => update({ fields: { ...(item.fields ?? {}), [key]: value } }),
    [item.fields, update],
  );

  useEffect(
    () =>
      registerSideSave("terms", async () => {
        const ok = termsRef.current ? await termsRef.current.save() : true;
        return { ok };
      }),
    [registerSideSave],
  );
  const onTermsDirty = useCallback((dirty: boolean) => setSideDirty("terms", dirty), [setSideDirty]);
  const onTermsError = useCallback((message: string) => setError(message), [setError]);

  function leaveFor(path: string) {
    if (draft.dirty && !window.confirm(t("content.unsavedLeave"))) return;
    navigate(path);
  }

  async function createTranslation(locale: string) {
    if (draft.dirty && !window.confirm(t("content.unsavedLeave"))) return;
    setTranslating(true);
    setError("");
    try {
      const res = await fetch(`/api/content/${encodeURIComponent(item.id)}/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; contentId?: string; error?: string };
      if (res.status === 409 && data.contentId) return navigate(`/admin/content/${data.contentId}`);
      if (!res.ok || !data.id) throw new Error(data.error ?? t("content.translationCreateFailed"));
      navigate(`/admin/content/${data.id}`);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setTranslating(false);
    }
  }

  async function deleteEntry() {
    if (item.deleteReason) return;
    if (!window.confirm(t("content.deleteConfirm"))) return;
    const res = await fetch(`/api/content/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? res.statusText);
      return;
    }
    navigate(contentListPath(menuItems, item.type) ?? "/admin/content");
  }

  return (
    <div className="jf-entry">
      {hint ? <p className="jf-field__hint jf-entry__hint">{hint}</p> : null}
      {pluginEditors.length > 0 && (
        <Tabs
          label={t("entry.tabs")}
          value={activeTab}
          onChange={setTab}
          className="jf-entry__tabs"
          items={[
            ...pluginEditors.map((editor, index) => ({ value: `plugin:${index}`, label: editor.label })),
            { value: "settings", label: t("entry.settings") },
          ]}
        />
      )}
      {pluginEditors.map((editor, index) => (
        <PluginEditor key={`${editor.pluginId}/${editor.id}`} draft={draft} item={item} editor={editor} hidden={activeTab !== `plugin:${index}`} />
      ))}
      <div className="jf-entry__settings" hidden={activeTab !== "settings"}>
      {item.type === "account" && <div className="jf-alert" role="note">{t("content.accountNotice")}</div>}
      {item.liveChangedSinceWorking && (
        <div className="jf-alert" role="status">
          {t("content.liveChanged")}
        </div>
      )}

      <Disclosure title={t("entry.details")} defaultOpen>
        <div className="jf-entry__stack">
          <div className="jf-field">
            <label className="jf-field__label" htmlFor="jf-entry-title">
              {t("content.title")}
            </label>
            <input id="jf-entry-title" className="jf-input" value={item.title} onChange={(e) => update({ title: e.target.value })} />
          </div>
          <div className="jf-field">
            <label className="jf-field__label" htmlFor="jf-entry-slug">
              {t("content.slug")}
            </label>
            <div className="jf-inputgroup">
              <span className="jf-inputgroup__prefix">/</span>
              <input id="jf-entry-slug" className="jf-input" value={item.slug ?? ""} onChange={(e) => update({ slug: e.target.value })} />
            </div>
          </div>
          <div className="jf-field">
            <label className="jf-field__label" htmlFor="jf-entry-excerpt">
              {t("content.excerpt")}
            </label>
            <textarea id="jf-entry-excerpt" className="jf-input" rows={3} value={item.excerpt ?? ""} onChange={(e) => update({ excerpt: e.target.value })} />
            <span className="jf-field__hint">{t("content.excerptHint")}</span>
          </div>
        </div>
      </Disclosure>

      {type && type.fields.length > 0 && (
        <Disclosure title={t("content.fieldsHeading")} defaultOpen>
          <div className="jf-entry__stack">
            {type.fields.map((field) => (
              <TypeFieldInput key={field.key} field={field} value={item.fields?.[field.key]} onChange={(value) => patchField(field.key, value)} />
            ))}
          </div>
        </Disclosure>
      )}

      <Disclosure title={t("content.publishHeading")} defaultOpen>
        <EntryPublishing draft={draft} item={item} publicHref={publicHref} language={language} previewEnabled={settings.preview !== false} sitePages={sitePages} />
      </Disclosure>

      {languages.length > 1 && (
        <Disclosure title={t("content.translations")} summary={language?.nativeName}>
          <div className="jf-entry__actions">
            {languages.map((lang) => {
              const translation = translations.find((entry) => entry.locale === lang.code);
              if (translation) {
                const current = translation.id === item.id;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    className="jf-btn jf-btn--ghost jf-btn--sm"
                    aria-current={current ? "page" : undefined}
                    disabled={translating || current}
                    onClick={() => leaveFor(`/admin/content/${translation.id}`)}
                  >
                    {lang.nativeName}
                    {translation.status !== "published" ? t("ui.contentEditPage.draft") : ""}
                  </button>
                );
              }
              return (
                <button
                  key={lang.code}
                  type="button"
                  className="jf-btn jf-btn--ghost jf-btn--sm"
                  disabled={translating}
                  title={t("content.addTranslation")}
                  onClick={() => void createTranslation(lang.code)}
                >
                  + {lang.nativeName}
                </button>
              );
            })}
          </div>
        </Disclosure>
      )}

      <div className="jf-entry__cards">
        <ContentTermsPanel
          ref={termsRef}
          contentId={item.id}
          contentType={item.type}
          canCreateTerms={role === "administrator" || role === "editor"}
          disabled={draft.saving !== "idle"}
          onDirty={onTermsDirty}
          onError={onTermsError}
        />
        {item.type !== "account" && item.type !== "auth" && <ContentVisibilityPanel contentId={item.id} disabled={draft.saving !== "idle"} />}
      </div>

      <EntryEditorPanels item={item} panels={visiblePanels} publicHref={publicHref} patchField={patchField} />

      {settings.comments !== "disabled" && (
        <Disclosure title={t("content.discussionHeading")}>
          <div className="jf-field">
            <label className="jf-field__label" htmlFor="jf-entry-comments">
              {t("content.commentsLabel")}
            </label>
            <select
              id="jf-entry-comments"
              className="jf-input"
              value={item.fields?.comments === "open" || item.fields?.comments === "closed" ? String(item.fields.comments) : "inherit"}
              onChange={(e) => patchField("comments", e.target.value === "inherit" ? undefined : e.target.value)}
            >
              <option value="inherit">{t("content.commentsUseSiteDefault")}</option>
              <option value="open">{t("content.commentsOpen")}</option>
              <option value="closed">{t("content.commentsClosed")}</option>
            </select>
            <span className="jf-field__hint">{t("content.commentsHint")}</span>
          </div>
        </Disclosure>
      )}

      <Disclosure title={t("content.advancedHeading")} defaultOpen={developerMode}>
        <div className="jf-entry__stack">
          {type?.cacheControlEditable && (
            <CacheControlField
              id="jf-entry-cache-control"
              value={typeof item.fields?.cacheControl === "string" ? item.fields.cacheControl : null}
              disabled={draft.saving !== "idle"}
              inheritLabelKey="contentTypes.cacheInheritType"
              hintKey="contentTypes.cachePostHint"
              onChange={(value) => patchField("cacheControl", value)}
            />
          )}
          {item.type !== "account" && item.type !== "auth" && (
            <IndexingField
              id="jf-entry-indexing"
              value={item.fields?.indexing === "index" || item.fields?.indexing === "noindex" ? item.fields.indexing : null}
              typeDefault={settings.indexing === "noindex" ? "noindex" : "index"}
              disabled={draft.saving !== "idle"}
              onChange={(value) => patchField("indexing", value ?? undefined)}
            />
          )}
          <dl className="jf-entry__details">
            <div className="jf-meta__row">
              <dt>{t("content.typeLabel")}</dt>
              <dd>{type?.label ?? item.type}</dd>
            </div>
            <div className="jf-meta__row">
              <dt>{t("content.permalinkLabel")}</dt>
              <dd>{publicHref}</dd>
            </div>
            <div className="jf-meta__row">
              <dt>{t("content.idLabel")}</dt>
              <dd>{item.id}</dd>
            </div>
          </dl>
          {developerMode && jsonPanel ? <div className="jf-entry__json">{jsonPanel}</div> : null}
          <button type="button" className="jf-btn jf-btn--danger jf-btn--sm" disabled={Boolean(item.deleteReason)} onClick={() => void deleteEntry()}>
            {t("common.delete")}
          </button>
          <p className="jf-field__hint">{item.deleteReason || t("content.deleteCannotBeUndone")}</p>
        </div>
      </Disclosure>
      </div>
    </div>
  );
}
