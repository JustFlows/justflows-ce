// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useT } from "../../../i18n/I18nProvider";

/** One stored hold row, as `GET /api/platform/tenants/:id/plugin-holds` returns it. */
export interface PluginHoldRow {
  tenantId: string;
  pluginId: string;
  effect: "hold" | "release";
  startsAt: string | null;
  reason: string | null;
  actionPath: string | null;
  setBy: string;
}

export interface PluginHoldsView {
  root: boolean;
  holds: PluginHoldRow[];
  inEffect: Array<{ pluginId: string }>;
}

/** The row that decides a plugin here: this workspace's own row wins over the every-workspace row. */
export function decidingHolds(view: PluginHoldsView, tenantId: string): PluginHoldRow[] {
  const byPlugin = new Map<string, PluginHoldRow>();
  for (const row of view.holds) {
    if (row.tenantId === "*" && !byPlugin.has(row.pluginId)) byPlugin.set(row.pluginId, row);
  }
  for (const row of view.holds) {
    if (row.tenantId === tenantId) byPlugin.set(row.pluginId, row);
  }
  return [...byPlugin.values()].sort((a, b) => a.pluginId.localeCompare(b.pluginId));
}

/**
 * Read-only: which plugins are held in this workspace and why. The plugin
 * that owns the policy sets and clears holds; operators change that policy
 * there, so the two never fight over the same rows.
 */
export default function PluginHoldsCard({ workspaceId }: { workspaceId: string }) {
  const { t, locale } = useT();
  const [view, setView] = useState<PluginHoldsView | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/platform/tenants/${encodeURIComponent(workspaceId)}/plugin-holds`)
      .then(async (res) => (res.ok ? ((await res.json()) as PluginHoldsView) : null))
      .then((data) => {
        if (!cancelled) setView(data);
      })
      .catch(() => {
        if (!cancelled) setView(null);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  if (!view) return null;
  const rows = decidingHolds(view, workspaceId);
  const held = new Set(view.inEffect.map((entry) => entry.pluginId));
  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
  };

  return (
    <section className="jf-card">
      <div className="jf-card__head">
        <h2 className="jf-card__title">{t("platform.holds.title")}</h2>
      </div>
      <div className="jf-card__body">
        <p className="jf-meta">{view.root ? t("platform.holds.root") : t("platform.holds.intro")}</p>
      </div>
      {!view.root && rows.length === 0 ? (
        <div className="jf-card__body">
          <p>{t("platform.holds.none")}</p>
        </div>
      ) : null}
      {!view.root && rows.length > 0 ? (
        <div className="jf-card__body--flush jf-tablewrap">
          <table className="jf-table">
            <thead>
              <tr>
                <th>{t("platform.holds.plugin")}</th>
                <th>{t("platform.holds.state")}</th>
                <th>{t("platform.holds.scope")}</th>
                <th>{t("platform.holds.reason")}</th>
                <th>{t("platform.holds.setBy")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.tenantId}:${row.pluginId}`}>
                  <td data-label={t("platform.holds.plugin")}><code>{row.pluginId}</code></td>
                  <td data-label={t("platform.holds.state")}>
                    {held.has(row.pluginId) ? (
                      <span className="jf-badge jf-badge--warn">{t("platform.holds.heldNow")}</span>
                    ) : row.effect === "release" ? (
                      <span className="jf-badge jf-badge--ok">{t("platform.holds.released")}</span>
                    ) : (
                      <span className="jf-badge jf-badge--info">{t("platform.holds.notYet")}</span>
                    )}
                    {row.startsAt && row.effect === "hold" ? (
                      <div className="jf-meta">{t("platform.holds.startsAt", { date: formatDate(row.startsAt) })}</div>
                    ) : null}
                  </td>
                  <td data-label={t("platform.holds.scope")}>
                    {row.tenantId === "*" ? t("platform.holds.everyWorkspace") : t("platform.holds.thisWorkspace")}
                  </td>
                  <td data-label={t("platform.holds.reason")}>{row.reason ?? "—"}</td>
                  <td data-label={t("platform.holds.setBy")}><code>{row.setBy}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
