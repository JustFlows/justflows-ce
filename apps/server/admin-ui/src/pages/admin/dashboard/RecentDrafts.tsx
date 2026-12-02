// SPDX-License-Identifier: MIT
import { useEffect, useMemo, useState } from "react";
import { Link } from "../../../admin-router";
import { NavGlyph } from "../../../components/Icon";
import { useContentTypeMenu } from "../../../components/PluginMenuProvider";
import { Badge } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { useT } from "../../../i18n/I18nProvider";
import { relativeTime } from "../../../lib/relative-time";
import { initialJson } from "../../../ssr-data";
import { RetryNote } from "./AttentionList";

interface ContentRow {
  id: string;
  type: string;
  title: string;
  status: string;
  publishOn?: string | null;
  updatedAt: string;
}

/** Drafts (newest edit first) and scheduled entries, through the same permission-scoped list as Content. */
export const DRAFTS_URL = "/api/content?status=draft&limit=5";
export const SCHEDULED_URL = "/api/content?status=scheduled&limit=5";

/** One list's rows (null until known), whether asking for them failed, and a way to ask again. */
function useRows(url: string, attempt: number): { rows: ContentRow[] | null; failed: boolean } {
  const [rows, setRows] = useState<ContentRow[] | null>(() => initialJson<{ items?: ContentRow[] }>(url)?.items ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch(url, { headers: { Accept: "application/json" } })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<{ items?: ContentRow[] }>;
      })
      .then((data) => {
        if (cancelled) return;
        setRows(data.items ?? []);
        setFailed(false);
      })
      .catch(() => {
        /** Keep what the server render showed, and say the rest is missing. */
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [url, attempt]);
  return { rows, failed };
}

/** "Continue where you left off": up to five entries to pick up, scheduled ones first. */
export function RecentDrafts() {
  const { t, locale } = useT();
  const types = useContentTypeMenu();
  const [attempt, setAttempt] = useState(0);
  const { rows: drafts, failed: draftsFailed } = useRows(DRAFTS_URL, attempt);
  const { rows: scheduled, failed: scheduledFailed } = useRows(SCHEDULED_URL, attempt);
  const failed = draftsFailed || scheduledFailed;
  const typeLabel = useMemo(() => new Map(types.map((type) => [type.slug, type.label])), [types]);

  const rows = useMemo(() => {
    const upcoming = (scheduled ?? [])
      .filter((row) => row.publishOn && new Date(row.publishOn).getTime() > Date.now())
      .sort((a, b) => String(a.publishOn).localeCompare(String(b.publishOn)));
    const seen = new Set(upcoming.map((row) => row.id));
    return [...upcoming, ...(drafts ?? []).filter((row) => !seen.has(row.id))].slice(0, 5);
  }, [drafts, scheduled]);

  return (
    <Card
      title={t("home.drafts.title")}
      actions={
        <Link className="jf-btn jf-btn--quiet jf-btn--sm" to="/admin/content?status=draft">
          {t("home.drafts.all")}
        </Link>
      }
    >
      {drafts === null && scheduled === null && !failed ? (
        <p className="jf-home__muted" role="status">
          {t("home.loading")}
        </p>
      ) : rows.length === 0 && failed ? null : rows.length === 0 ? (
        <p className="jf-home__muted">{t("home.drafts.empty")}</p>
      ) : (
        <ul className="jf-home__list">
          {rows.map((row) => {
            const upcoming = Boolean(row.publishOn && new Date(row.publishOn).getTime() > Date.now());
            const when = upcoming
              ? t("home.drafts.goesLive", { when: relativeTime(row.publishOn!, locale) })
              : t("home.drafts.edited", { when: relativeTime(row.updatedAt, locale) });
            return (
              <li key={row.id} className="jf-home__row">
                <NavGlyph icon={upcoming ? "clock" : "file"} className="jf-home__icon" />
                <span className="jf-home__text">
                  <Link className="jf-home__title" to={`/admin/content/${encodeURIComponent(row.id)}`}>
                    {row.title || t("palette.untitled")}
                  </Link>
                  <span className="jf-home__meta">
                    {typeLabel.get(row.type) ?? row.type} · {when}
                  </span>
                </span>
                <Badge tone={upcoming ? "info" : "neutral"}>{upcoming ? t("home.drafts.scheduled") : t("home.drafts.draft")}</Badge>
              </li>
            );
          })}
        </ul>
      )}
      {failed ? <RetryNote message={t("home.drafts.failed")} onRetry={() => setAttempt((n) => n + 1)} /> : null}
    </Card>
  );
}
