// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { Link } from "../../../admin-router";
import { NavGlyph } from "../../../components/Icon";
import { Badge } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { useNavAccess } from "../../../components/useNavAccess";
import { useT } from "../../../i18n/I18nProvider";
import { initialJson } from "../../../ssr-data";
import { adminHref, attentionChecks, checkTitle, type SecurityCenterReport } from "../security/security-checks";

/** One thing on Home that needs the user, with the screen that deals with it. */
export interface AttentionItem {
  id: string;
  icon: string;
  title: string;
  tone: "warn" | "error" | "info";
  badge: string;
  href: string;
  action: string;
}

const MAX_SECURITY = 3;

/** What one source answered: its body, or that it could not be asked. */
type Answer<T> = { data: T | null; failed: boolean };

const SKIPPED: Answer<never> = { data: null, failed: false };

/** GET JSON from an admin route; a refusal or network error counts as failed. */
async function getJson<T>(url: string): Promise<Answer<T>> {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    return res.ok ? { data: (await res.json()) as T, failed: false } : { data: null, failed: true };
  } catch {
    return { data: null, failed: true };
  }
}

/**
 * Collect what needs attention from the screens that already own it: waiting
 * comments, a core update, and failing Security Center checks. Each source is
 * asked only when the viewer may open its screen, so at most three requests.
 */
export function useAttentionItems(): { items: AttentionItem[]; loading: boolean; failed: boolean; retry: () => void } {
  const { t } = useT();
  const { canOpen } = useNavAccess();
  const mayModerate = canOpen("/admin/comments");
  const mayUpdate = canOpen("/admin/settings/updates");
  const maySecure = canOpen("/admin/settings/security");
  const [pending, setPending] = useState<number | null>(null);
  const [update, setUpdate] = useState<{ updateAvailable?: boolean; updates?: Array<{ availableVersion?: string }> } | null>(
    () => initialJson("/api/updates") ?? null,
  );
  const [security, setSecurity] = useState<SecurityCenterReport | null>(null);
  const [loading, setLoading] = useState(true);
  /** Some source could not be checked, so "all clear" would not be true. */
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      mayModerate ? getJson<{ total?: number }>("/api/comments?status=pending&limit=1") : SKIPPED,
      mayUpdate ? getJson<typeof update>("/api/updates") : SKIPPED,
      maySecure ? getJson<SecurityCenterReport>("/api/security/center") : SKIPPED,
    ]).then(([comments, updates, report]) => {
      if (cancelled) return;
      setPending(typeof comments.data?.total === "number" ? comments.data.total : null);
      if (updates.data) setUpdate(updates.data);
      setSecurity(report.data);
      setFailed(comments.failed || updates.failed || report.failed);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [mayModerate, mayUpdate, maySecure, attempt]);

  const items: AttentionItem[] = [];
  if (pending && pending > 0) {
    items.push({
      id: "comments",
      icon: "chat",
      title: t("home.attention.comments", { count: pending }),
      tone: "warn",
      badge: String(pending),
      href: "/admin/comments",
      action: t("home.attention.review"),
    });
  }
  if (mayUpdate && update?.updateAvailable) {
    items.push({
      id: "update",
      icon: "refresh",
      title: t("home.attention.update", { version: update.updates?.[0]?.availableVersion ?? "" }),
      tone: "info",
      badge: t("home.attention.new"),
      href: "/admin/settings/updates",
      action: t("home.attention.open"),
    });
  }
  for (const check of attentionChecks(security?.checks ?? []).filter((check) => check.id !== "runtime.update").slice(0, MAX_SECURITY)) {
    items.push({
      id: `security:${check.id}`,
      icon: "shield",
      title: t(checkTitle(check.id)),
      tone: check.status === "fail" ? "error" : "warn",
      badge: t(`security.center.status.${check.status}`),
      href: adminHref(check.href) ?? "/admin/settings/security",
      action: t("home.attention.open"),
    });
  }
  return { items, loading, failed, retry: () => setAttempt((n) => n + 1) };
}

/** "Needs your attention": everything that waits on the user, or a calm all-clear. */
export function AttentionList() {
  const { t } = useT();
  const { items, loading, failed, retry } = useAttentionItems();
  return (
    <Card title={t("home.attention.title")}>
      {loading && items.length === 0 ? (
        <p className="jf-home__muted" role="status">
          {t("home.loading")}
        </p>
      ) : items.length === 0 && failed ? null : items.length === 0 ? (
        <p className="jf-home__clear">
          <Badge tone="ok">{t("home.attention.clearBadge")}</Badge> {t("home.attention.clear")}
        </p>
      ) : (
        <ul className="jf-home__list">
          {items.map((item) => (
            <li key={item.id} className="jf-home__row">
              <NavGlyph icon={item.icon} className="jf-home__icon" />
              <span className="jf-home__text">
                <span className="jf-home__title">{item.title}</span>
              </span>
              <Badge tone={item.tone}>{item.badge}</Badge>
              <Link className="jf-btn jf-btn--quiet jf-btn--sm" to={item.href}>
                {item.action}
                <span className="jf-sr-only">: {item.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!loading && failed ? <RetryNote message={t("home.attention.failed")} onRetry={retry} /> : null}
    </Card>
  );
}

/** Why part of a card is missing, with a way to ask again. */
export function RetryNote({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useT();
  return (
    <p className="jf-home__failed" role="alert">
      <span>{message}</span>
      <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm" onClick={onRetry}>
        {t("home.retry")}
      </button>
    </p>
  );
}
