import { useState } from "react";
import { useParams } from "react-router-dom";
import { Navigate, useNavigate } from "../../../admin-router";
import { ShellBar } from "@components/builder/shell/BuilderShell";
import RevisionsDialog from "@components/builder/shell/RevisionsDialog";
import EditorAiActions, { type EditorAiChanges } from "../../../components/ai/EditorAiActions";
import AiErrorBoundary from "../../../components/ai/AiErrorBoundary";
import { usePluginMenuItems } from "@components/PluginMenuProvider";
import { EntryPanel } from "@components/entry/EntryPanel";
import { EntryPublishButton } from "@components/entry/EntryPublishButton";
import { entryDraftNotice } from "@components/entry/EntryDraftNotice";
import { editsAsForm, useActiveLanguages, useContentTypeInfo } from "@components/entry/entry-data";
import { useEntryDraft } from "@components/entry/useEntryDraft";
import { contentEditorsFor, contentListPath } from "../../../config/admin-nav";
import { useT } from "../../../i18n/I18nProvider";

/**
 * Opening an entry. Entries open in the block editor, where their settings
 * sit beside the canvas; this page redirects there. Form-first entries (see
 * `editsAsForm`) are edited here, with the same top bar, Publish button and
 * settings panel on the same draft, and a button to edit the body.
 */
export default function EditContentPage() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useT();
  const draft = useEntryDraft(id);
  const { item, loading, error, saveState, dirty, update } = draft;
  const type = useContentTypeInfo(item?.type);
  const { languages } = useActiveLanguages();
  const menuItems = usePluginMenuItems();
  const [revisionsOpen, setRevisionsOpen] = useState(false);

  if ((loading && !item) || (item && !type)) return <EditorSkeleton loadingLabel={t("common.loading")} />;

  if (!item) {
    return (
      <div className="jf-page">
        <div className="jf-alert jf-alert--error" role="alert">
          <p>{error || t("content.notFoundFallback")}</p>
          <button type="button" className="jf-btn jf-btn--primary" onClick={draft.retry}>
            {t("builder.shell.retry")}
          </button>
        </div>
      </div>
    );
  }

  const builderPath = `/admin/content/${encodeURIComponent(item.id)}/builder`;
  if (!editsAsForm(type?.settings.editor, contentEditorsFor(menuItems, item.type).length)) {
    return <Navigate to={builderPath} replace />;
  }

  const listPath = contentListPath(menuItems, item.type) ?? `/admin/content?type=${encodeURIComponent(item.type)}`;

  return (
    <div className="jf-entry-page">
      <RevisionsDialog
        open={revisionsOpen}
        onClose={() => setRevisionsOpen(false)}
        loadItems={draft.loadRevisionItems}
        loadBlocks={draft.loadRevisionBlocks}
        currentBlocks={item.blocks?.blocks ?? []}
        onRestore={draft.restoreRevision}
        restoreHint={t("builder.shell.restoreHintPage")}
      />
      <ShellBar
        bar={{
          title: item.title || t("content.title"),
          subtitle: type?.label,
          onExit: () => {
            if (dirty && !window.confirm(t("builder.shell.leaveUnsaved"))) return;
            navigate(listPath);
          },
          saveState,
          saveError: error,
          notice: entryDraftNotice(draft, t),
          actions: (
            <>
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
              <button
                type="button"
                className="jf-btn jf-btn--onbar"
                onClick={() => {
                  if (dirty && !window.confirm(t("builder.shell.leaveUnsaved"))) return;
                  navigate(builderPath);
                }}
              >
                {t("content.openPageBuilder")}
              </button>
              <button type="button" className="jf-btn jf-btn--onbar" onClick={() => setRevisionsOpen(true)}>
                {t("builder.shell.revisions")}
              </button>
              <EntryPublishButton draft={draft} item={item} />
            </>
          ),
        }}
      />
      <div className="jf-page jf-entry-page__body">
        <EntryPanel draft={draft} item={item} type={type} />
      </div>
    </div>
  );
}

function EditorSkeleton({ loadingLabel }: { loadingLabel: string }) {
  return (
    <div className="jf-page" aria-busy="true" aria-label={loadingLabel}>
      <div className="jf-skeleton" style={{ height: 56 }} />
      <div className="jf-skeleton" style={{ height: 320, maxWidth: 760 }} />
    </div>
  );
}
