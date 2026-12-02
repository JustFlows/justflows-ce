// SPDX-License-Identifier: MIT
import type { ReactNode } from "react";
import type { EntryDraft } from "./useEntryDraft";

/**
 * What the editor bar shows under itself when the draft needs a decision:
 * someone else changed the entry (load theirs or overwrite), or this browser
 * kept edits the server never received (restore or discard).
 */
export function entryDraftNotice(draft: EntryDraft, t: (key: string, vars?: Record<string, string | number>) => string): ReactNode {
  const { conflict, recovery, loadLatest, overwrite, restoreRecovery, discardRecovery } = draft;
  return conflict ? (
    <>
      <p>
        {conflict.code === "draft_conflict"
          ? conflict.updatedByName
            ? t("builder.shell.conflictDraftBy", { name: conflict.updatedByName })
            : t("builder.shell.conflictDraft")
          : t("builder.shell.conflictLive")}
      </p>
      <button type="button" className="jf-btn jf-btn--sm jf-btn--primary" onClick={loadLatest}>
        {t("builder.shell.loadLatest")}
      </button>
      <button type="button" className="jf-btn jf-btn--sm" onClick={() => void overwrite()}>
        {t("builder.shell.overwrite")}
      </button>
    </>
  ) : recovery ? (
    <>
      <p>{t("builder.shell.recoveryFound", { time: new Date(recovery.savedAt).toLocaleString() })}</p>
      <button type="button" className="jf-btn jf-btn--sm jf-btn--primary" onClick={restoreRecovery}>
        {t("builder.shell.restore")}
      </button>
      <button type="button" className="jf-btn jf-btn--sm" onClick={discardRecovery}>
        {t("builder.shell.discard")}
      </button>
    </>
  ) : undefined;
}
