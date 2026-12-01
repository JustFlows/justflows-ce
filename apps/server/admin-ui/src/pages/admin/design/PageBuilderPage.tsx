import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useNavigate } from "../../../admin-router";
import PageBuilder from "@components/builder/PageBuilder";
import HeaderRefField from "@components/builder/HeaderRefField";
import { fieldsWithHeaderRef, headerRefFromFields } from "../../../lib/page-header";
import { usesBlockEditor } from "../../../lib/content-layout";
import { useEntryDraft } from "@components/entry/useEntryDraft";
import { EntryPanel } from "@components/entry/EntryPanel";
import { entryDraftNotice } from "@components/entry/EntryDraftNotice";
import { EntryPublishButton } from "@components/entry/EntryPublishButton";
import { editsAsForm, useActiveLanguages, useContentTypeInfo } from "@components/entry/entry-data";
import { usePluginMenuItems } from "@components/PluginMenuProvider";
import EditorAiActions, { type EditorAiChanges } from "@components/ai/EditorAiActions";
import AiErrorBoundary from "@components/ai/AiErrorBoundary";
import { contentEditorsFor, contentListPath } from "../../../config/admin-nav";
import { useT } from "../../../i18n/I18nProvider";
import RevisionsDialog from "@components/builder/shell/RevisionsDialog";
import GlobalStylesPanel from "@components/builder/GlobalStylesPanel";
import type { TemplateContextValue } from "@components/builder/template-defaults-context";
import SiteContextPanel from "@components/builder/SiteContextPanel";
import { reusableEditPath } from "../../../lib/reusable-blocks";
import { fetchSiteContext, rememberBuilderReturn, siteRegionEditPath, takeBuilderReturn, type SiteContextData } from "../../../lib/site-context";

export default function PageBuilderPage() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useT();
  const draft = useEntryDraft(id);
  const { item, loading, error, saveState, dirty, update } = draft;
  const [mergeTags, setMergeTags] = useState<Record<string, string> | undefined>(undefined);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const menuItems = usePluginMenuItems();
  const { languages } = useActiveLanguages();

  const itemId = item?.id;
  const itemType = item?.type;
  /** The content type decides the layout and what can be added (`settings.allowedBlocks`, `settings.patternCategories`). */
  const typeInfo = useContentTypeInfo(itemType);
  /** The server's resolved editor (type setting, page default, or a plugin's `content.editor` filter). */
  const blockEditor = typeInfo?.editor === "blocks";
  const typeLimits = {
    allowedBlocks: typeInfo?.settings.allowedBlocks ?? undefined,
    patternCategories: typeInfo?.settings.patternCategories ?? undefined,
  };
  useEffect(() => {
    if (!itemId) return;
    fetch(`/api/content/${encodeURIComponent(itemId)}/merge-tags`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { tags?: Record<string, string> } | null) => {
        if (body?.tags && Object.keys(body.tags).length > 0) setMergeTags(body.tags);
      })
      .catch(() => undefined);
  }, [itemId]);

  /**
   * The template this content renders through, for its style defaults
   * (justflows-ce#301). Declared before the early returns below, as every hook must be.
   */
  const [templateContext, setTemplateContext] = useState<TemplateContextValue | null>(null);
  /** The page's surroundings for the canvas and the Site tab (justflows-ce#303). */
  const [siteContext, setSiteContext] = useState<SiteContextData | null>(null);
  const contentType = item?.type;
  const contentSlug = item?.slug;
  const headerRef = item ? headerRefFromFields(item.fields) : undefined;
  useEffect(() => {
    if (!contentType) return;
    let alive = true;
    fetchSiteContext({ contentType, slug: contentSlug, contentId: id, headerRef })
      .then((data) => {
        if (!alive) return;
        setSiteContext(data);
        const tpl = data?.template;
        setTemplateContext(tpl && Object.keys(tpl.templateDefaults).length ? { slug: tpl.slug, defaults: tpl.templateDefaults } : null);
      })
      .catch(() => {
        if (alive) {
          setSiteContext(null);
          setTemplateContext(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [contentType, contentSlug, headerRef, id]);
  /** Leave for a site-wide part, remembering the selection so coming back restores it. */
  const enterSiteContext = (region: "header" | "template" | "footer", slug: string | null | undefined, selectedId: string | null) => {
    rememberBuilderReturn(id, selectedId);
    navigate(siteRegionEditPath(region, `/admin/content/${id}/builder`, slug));
  };
  const [initialSelectedId] = useState<string | null>(() => takeBuilderReturn(id));

  if (loading && !item) {
    return (
      <div className="jf-center" role="status" aria-live="polite">
        {t("pageBuilderPage.loading")}
      </div>
    );
  }

  if (!item) {
    return (
      <div className="jf-center">
        <div className="jf-alert jf-alert--error" role="alert">
          <p>{error || t("pageBuilderPage.notFound")}</p>
          <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.75rem" }}>
            <button type="button" className="jf-btn jf-btn--primary" onClick={draft.retry}>
              {t("builder.shell.retry")}
            </button>
            <button type="button" className="jf-btn" onClick={() => navigate(`/admin/content/${id}`)}>
              {t("common.back")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isPage = usesBlockEditor(item.type, blockEditor);
  const previewUrl = item.slug ? `${item.slug.startsWith("/") ? item.slug : `/${item.slug}`}?preview=1` : null;

  const notice = entryDraftNotice(draft, t);

  return (
    <>
    <RevisionsDialog
      open={revisionsOpen}
      onClose={() => setRevisionsOpen(false)}
      loadItems={draft.loadRevisionItems}
      loadBlocks={draft.loadRevisionBlocks}
      currentBlocks={item.blocks?.blocks ?? []}
      onRestore={draft.restoreRevision}
      restoreHint={t("builder.shell.restoreHintPage")}
    />
    <PageBuilder
      value={item.blocks ?? { version: 1, blocks: [] }}
      onChange={(blocks) => update({ blocks })}
      isPage={isPage}
      allowedBlockTypes={typeLimits.allowedBlocks}
      patternCategories={typeLimits.patternCategories}
      mergeTags={mergeTags}
      contentLocale={item.locale}
      context={isPage ? "page" : "post"}
      stylesPanel={<GlobalStylesPanel />}
      templateContext={templateContext}
      siteContext={siteContext}
      siteContextMeta={{ title: item.title, publishedAt: item.publishedAt ?? null, contentType: item.type }}
      onEnterSiteContext={enterSiteContext}
      onEditReusable={(reusableId, selectedId) => {
        if (dirty && !window.confirm(t("builder.shell.leaveUnsaved"))) return;
        rememberBuilderReturn(id, selectedId);
        navigate(reusableEditPath(reusableId, `/admin/content/${id}/builder`));
      }}
      initialSelectedId={initialSelectedId}
      sitePanel={<SiteContextPanel context={siteContext} onEnter={(region, slug) => enterSiteContext(region, slug, null)} />}
      documentPanel={(jsonPanel) => <EntryPanel draft={draft} item={item} type={typeInfo} jsonPanel={jsonPanel} hint={t("entry.selectHint")} />}
      shellBar={{
        title: item.title || t("pageBuilderPage.untitledPage"),
        subtitle: `${t("pageBuilderPage.statusLine", { status: item.status })}${item.hasWorkingRevision ? t("pageBuilderPage.draftChangesSuffix") : ""}`,
        onExit: () => {
          if (dirty && !window.confirm(t("builder.shell.leaveUnsaved"))) return;
          /** Form-first entries go back to their form; everything else to its list. */
          navigate(
            editsAsForm(typeInfo?.settings.editor, contentEditorsFor(menuItems, item.type).length)
              ? `/admin/content/${id}`
              : (contentListPath(menuItems, item.type) ?? `/admin/content?type=${encodeURIComponent(item.type)}`),
          );
        },
        saveState,
        saveError: error,
        previewUrl,
        notice,
        actions: (
          <>
            {isPage && (
              <HeaderRefField
                contentId={item.id}
                value={headerRefFromFields(item.fields)}
                onChange={(ref) => update({ fields: fieldsWithHeaderRef(item.fields, ref) })}
                compact
              />
            )}
            <AiErrorBoundary>
              <EditorAiActions
                item={{ ...item, excerpt: item.excerpt ?? undefined }}
                languages={languages}
                onApply={(changes: EditorAiChanges) => update(changes as Parameters<typeof update>[0])}
                onTranslationCreated={(translationId) => {
                  if (dirty && !window.confirm(t("content.unsavedLeave"))) return;
                  navigate(`/admin/content/${translationId}`);
                }}
              />
            </AiErrorBoundary>
            <button type="button" className="jf-btn jf-btn--onbar" onClick={() => setRevisionsOpen(true)}>
              {t("builder.shell.revisions")}
            </button>
            <EntryPublishButton draft={draft} item={item} />
          </>
        ),
      }}
    />
    </>
  );
}
