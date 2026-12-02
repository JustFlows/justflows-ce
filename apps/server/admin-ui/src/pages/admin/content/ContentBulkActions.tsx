// SPDX-License-Identifier: MIT
import { useState } from "react";
import { SelectionBar } from "../../../components/ui/SelectionBar";
import { useT } from "../../../i18n/I18nProvider";
import { runLimited } from "../../../lib/run-limited";
import { MenuButton } from "../../../components/ui/MenuButton";
import type { ListTaxonomy } from "./content-taxonomies";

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

/** The server's refusal as an error, with its message when it sent one. */
async function refusal(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(body.error ?? String(res.status));
}

/**
 * Add one category or tag to an entry and keep the terms it has. Reads the
 * entry's terms, then saves that taxonomy's list with the new term through
 * the editor's own endpoint, so the same checks run. Does nothing when the
 * entry already carries it.
 */
export async function addTermToEntry(id: string, taxonomy: string, termId: string): Promise<void> {
  const url = `/api/content/${encodeURIComponent(id)}/terms`;
  const current = await fetch(url);
  if (!current.ok) throw await refusal(current);
  const { terms = [] } = (await current.json()) as { terms?: Array<{ id: string; taxonomy: string }> };
  const kept = terms.filter((term) => term.taxonomy === taxonomy).map((term) => term.id);
  if (kept.includes(termId)) return;
  const saved = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ terms: { [taxonomy]: [...kept, termId] } }),
  });
  if (!saved.ok) throw await refusal(saved);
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
 * Publish, unpublish or trash the selected entries, or add a category or tag
 * to them. Unpublish applies only to published ones. Reports how many changed
 * and lists any that could not be.
 */
export function ContentBulkActions({
  selected,
  onClear,
  onDone,
  taxonomies = [],
}: {
  selected: ReadonlyArray<{ id: string; title: string; status: string }>;
  /** Categories and tags the selected entries can be added to. */
  taxonomies?: readonly ListTaxonomy[];

  onClear: () => void;
  /** Called after an action ran, so the list can reload, report, and keep the failed rows selected. */
  onDone: (outcome: BulkOutcome) => void;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const published = selected.filter((row) => row.status === "published");

  async function run(action: BulkAction) {
    await runOn((action === "unpublish" ? published : selected).slice(0, BULK_LIMIT), (id) => runBulkAction(action, id));
  }

  async function runOn(targets: ReadonlyArray<{ id: string; title: string }>, change: (id: string) => Promise<void>) {
    if (targets.length === 0) return;
    setBusy(true);
    const outcomes = await runLimited(targets, PARALLEL, (row) => change(row.id));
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
      {taxonomies.length > 0 && !busy && (
        <MenuButton
          label={t("content.list.bulk.addTo")}
          menuLabel={t("content.list.bulk.addToMenu")}
          className="jf-btn jf-btn--sm"
          align="start"
          actions={taxonomies.flatMap((taxonomy) =>
            taxonomy.terms.map((term) => ({
              id: `${taxonomy.slug}:${term.id}`,
              label: `${taxonomy.name}: ${term.name}`,
              icon: "tag",
              onSelect: () => void runOn(selected.slice(0, BULK_LIMIT), (id) => addTermToEntry(id, taxonomy.slug, term.id)),
            })),
          )}
        />
      )}
      <button type="button" className="jf-btn jf-btn--sm jf-btn--danger" disabled={busy} onClick={() => void run("trash")}>
        {t("content.list.bulk.trash")}
      </button>
    </SelectionBar>
  );
}
