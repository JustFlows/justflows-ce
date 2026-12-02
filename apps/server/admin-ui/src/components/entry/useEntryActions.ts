// SPDX-License-Identifier: MIT
import { useCallback, useState } from "react";
import { useT } from "../../i18n/I18nProvider";
import { expectedVersions, type EntryDraft, type EntryItem } from "./useEntryDraft";

/**
 * Entry actions beyond saving, shared by the Publish button and the
 * Publishing section: unpublish, drop draft changes, and compare the draft
 * with what is live. Failures show as the draft's error.
 */
export function useEntryActions(draft: EntryDraft, item: EntryItem) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [compare, setCompare] = useState<Array<{ field: string }> | null>(null);
  const { setError, adopt, reload } = draft;

  const run = useCallback(
    async (action: () => Promise<void>) => {
      setBusy(true);
      setError("");
      try {
        await action();
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [setError],
  );

  const unpublish = useCallback(
    () =>
      run(async () => {
        const res = await fetch(`/api/content/${encodeURIComponent(item.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "draft", ...expectedVersions(item) }),
        });
        const data = (await res.json().catch(() => ({}))) as EntryItem & { error?: string };
        if (!res.ok) throw new Error(data.error ?? t("content.unpublishFailed"));
        adopt(data);
      }),
    [adopt, item, run, t],
  );

  const discardDraft = useCallback(() => {
    if (!window.confirm(t("content.discardDraftConfirm"))) return Promise.resolve();
    return run(async () => {
      const res = await fetch(`/api/content/${encodeURIComponent(item.id)}/discard-draft`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? t("content.discardFailed"));
      setCompare(null);
      reload();
    });
  }, [item.id, reload, run, t]);

  const loadCompare = useCallback(
    () =>
      run(async () => {
        const res = await fetch(`/api/content/${encodeURIComponent(item.id)}/revisions/compare`);
        const data = (await res.json().catch(() => ({}))) as { entries?: Array<{ field: string }> };
        setCompare(data.entries ?? []);
      }),
    [item.id, run],
  );

  return { busy, run, unpublish, discardDraft, loadCompare, compare };
}
