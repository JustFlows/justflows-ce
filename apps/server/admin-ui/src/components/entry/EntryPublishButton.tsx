// SPDX-License-Identifier: MIT
import { SplitButton, type SplitAction } from "../ui/SplitButton";
import { useT } from "../../i18n/I18nProvider";
import { useEntryActions } from "./useEntryActions";
import type { EntryDraft, EntryItem } from "./useEntryDraft";

/**
 * The editor's main button. A draft shows Publish; a published entry with
 * changes shows Publish changes; a published entry with nothing pending
 * shows Save. Save as draft and Unpublish sit in its menu, and scheduling
 * lives in the entry's Publishing section.
 */
export function EntryPublishButton({ draft, item }: { draft: EntryDraft; item: EntryItem }) {
  const { t } = useT();
  const { busy, unpublish } = useEntryActions(draft, item);
  const blocked = busy || draft.saving !== "idle" || Boolean(draft.conflict);
  const published = item.status === "published";
  const pending = item.hasWorkingRevision || draft.dirty;
  const nothingToPublish = published && !pending;

  const actions: SplitAction[] = [
    { id: "save", label: t("content.saveDraft"), onSelect: () => void draft.persist("manual"), disabled: blocked },
    { id: "unpublish", label: t("content.unpublish"), onSelect: () => void unpublish(), disabled: blocked || !published || pending, danger: true },
  ];

  return (
    <SplitButton
      label={nothingToPublish ? t("common.save") : published ? t("content.publishDraft") : t("content.publish")}
      onClick={() => void draft.persist("manual", !nothingToPublish)}
      disabled={blocked}
      menuLabel={t("entry.moreActions")}
      actions={actions}
    />
  );
}
