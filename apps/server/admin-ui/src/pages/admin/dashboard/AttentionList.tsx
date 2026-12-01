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

/** GET JSON from an admin route, or null when it is refused or fails. */
async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * Collect what needs attention from the screens that already own it: waiting
 * comments, a core update, and failing Security Center checks. Each source is
 * asked only when the viewer may open its screen, so at most three requests.
 */
export function useAttentionItems(): { items: AttentionItem[]; loading: boolean } {
  const { t } = useT();
  const { canOpen } = useNavAccess();
  const mayModerate = canOpen("/admin/comments");
  const mayUpdate = canOpen("/admin/updates");
  const maySecure = canOpen("/admin/security");
  const [pending, setPending] = useState<number | null>(null);
  const [update, setUpdate] = useState<{ updateAvailable?: boolean; updates?: Array<{ availableVersion?: string }> } | null>(
    () => initialJson("/api/updates") ?? null,
  );
  const [security, setSecurity] = useState<SecurityCenterReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      mayModerate ? getJson<{ total?: number }>("/api/comments?status=pending&limit=1") : Promise.resolve(null),
      mayUpdate ? getJson<typeof update>("/api/updates") : Promise.resolve(null),
      maySecure ? getJson<SecurityCenterReport>("/api/security/center") : Promise.resolve(null),
    ]).then(([comments, updates, report]) => {
      if (cancelled) return;
      setPending(typeof comments?.total === "number" ? comments.total : null);
      if (updates) setUpdate(updates);
      setSecurity(report);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [mayModerate, mayUpdate, maySecure]);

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
      href: "/admin/updates",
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
      href: adminHref(check.href) ?? "/admin/security",
      action: t("home.attention.open"),
    });
  }
  return { items, loading };
}

/** "Needs your attention": everything that waits on the user, or a calm all-clear. */
export function AttentionList() {
  const { t } = useT();
  const { items, loading } = useAttentionItems();
  return (
    <Card title={t("home.attention.title")}>
      {loading && items.length === 0 ? (
        <p className="jf-home__muted" role="status">
          {t("home.loading")}
        </p>
      ) : items.length === 0 ? (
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
    </Card>
  );
}
