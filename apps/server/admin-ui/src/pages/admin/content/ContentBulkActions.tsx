// SPDX-License-Identifier: MIT
import { useState } from "react";
import { SelectionBar } from "../../../components/ui/SelectionBar";
import { useT } from "../../../i18n/I18nProvider";
import { runLimited } from "../../../lib/run-limited";

export type BulkAction = "publish" | "unpublish" | "trash";

/** Most entries one bulk action may change, and how many requests run at once. */
export const BULK_LIMIT = 100;
const PARALLEL = 4;

/**
 * One entry, through the same endpoint the editor uses, so every permission
 * check, hook and audit entry still runs per entry. Rejects with the server's
 * message when it refuses.
 */
export async function runBulkAction(action: BulkAction, id: string): Promise<void> {
  const url = `/api/content/${encodeURIComponent(id)}`;
  const init: RequestInit =
    action === "publish"
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }
      : action === "unpublish"
        ? { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "draft" }) }
        : { method: "DELETE" };
  const res = await fetch(action === "publish" ? `${url}/publish` : url, init);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? String(res.status));
  }
}

/** What one bulk run did: how many changed, and which could not be. */
export interface BulkOutcome {
  ok: number;
  failed: Array<{ id: string; title: string; error: string }>;
}

/** "3 entries changed. 1 could not be changed: Title (reason)" */
export function BulkNotice({ outcome }: { outcome: BulkOutcome }) {
  const { t } = useT();
  return (
    <p className="jf-bulknotice" role="status">
      {t("content.list.bulk.done", { count: outcome.ok })}
      {outcome.failed.length > 0 ? (
        <span className="jf-bulknotice__failed">
          {" "}
          {t("content.list.bulk.failed", { count: outcome.failed.length })}{" "}
          {outcome.failed
            .slice(0, 3)
            .map((failure) => (failure.error ? `${failure.title} (${failure.error})` : failure.title))
            .join(", ")}
        </span>
      ) : null}
    </p>
  );
}

/**
 * Publish, unpublish or trash the selected entries. Unpublish applies only to
 * published ones. Reports how many changed and lists any that could not be.
 */
export function ContentBulkActions({
  selected,
  onClear,
  onDone,
}: {
  selected: ReadonlyArray<{ id: string; title: string; status: string }>;

  onClear: () => void;
  /** Called after an action ran, so the list can reload, report, and keep the failed rows selected. */
  onDone: (outcome: BulkOutcome) => void;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const published = selected.filter((row) => row.status === "published");

  async function run(action: BulkAction) {
    const targets = (action === "unpublish" ? published : selected).slice(0, BULK_LIMIT);
    if (targets.length === 0) return;
    setBusy(true);
    const outcomes = await runLimited(targets, PARALLEL, (row) => runBulkAction(action, row.id));
    const failed = outcomes
      .filter((outcome) => !outcome.ok)
      .map((outcome) => ({
        id: outcome.item.id,
        title: outcome.item.title,
        error: outcome.ok ? "" : outcome.error instanceof Error ? outcome.error.message : "",
      }));
    setBusy(false);
    onDone({ ok: outcomes.length - failed.length, failed });
  }

  return (
    <SelectionBar
      summary={t("content.list.bulk.selected", { count: selected.length })}
      onClear={onClear}
      clearLabel={t("content.list.bulk.clear")}
      status={busy ? t("content.list.bulk.working") : null}
    >
      <button type="button" className="jf-btn jf-btn--sm" disabled={busy} onClick={() => void run("publish")}>
        {t("content.list.bulk.publish")}
      </button>
      <button type="button" className="jf-btn jf-btn--sm" disabled={busy || published.length === 0} onClick={() => void run("unpublish")}>
        {t("content.list.bulk.unpublish")}
      </button>
      <button type="button" className="jf-btn jf-btn--sm jf-btn--danger" disabled={busy} onClick={() => void run("trash")}>
        {t("content.list.bulk.trash")}
      </button>
    </SelectionBar>
  );
}
