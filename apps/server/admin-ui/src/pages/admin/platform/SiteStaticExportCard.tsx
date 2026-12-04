// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useState } from "react";
import { useT } from "../../../i18n/I18nProvider";
import { pollStaticExportJob, readStaticExportJson, type StaticExportJob } from "../../../lib/static-export-request";

interface ExportView {
  installationRoot?: boolean;
  installationEnabled?: boolean;
  siteEnabled?: boolean;
  mode?: "full" | "on-demand";
  hasExport?: boolean;
  onDemand?: { pages: number; stale: number } | null;
  lastRun?: { generatedAt: string; mode: string; pages: number; assets: number } | null;
  running?: boolean;
  job?: StaticExportJob | null;
  error?: string;
  retryAfterSeconds?: number;
  ok?: boolean;
  jobId?: string;
  removed?: boolean;
}

/**
 * Run, refresh, or remove one website's static export from Platform → Website.
 * The installation's mode and limits stay on the main site's Tools page.
 */
export default function SiteStaticExportCard({ siteId, disabled }: { siteId: string; disabled: boolean }) {
  const { t } = useT();
  const endpoint = `/api/platform/sites/${encodeURIComponent(siteId)}/static-export`;
  const [view, setView] = useState<ExportView | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [log, setLog] = useState<string[]>([]);

  const load = useCallback(async () => {
    const res = await fetch(endpoint);
    const body = (await res.json().catch(() => ({}))) as ExportView;
    if (!res.ok) throw new Error(body.error ?? t("platform.staticExportLoadFailed"));
    setView(body);
    setEnabled(body.siteEnabled !== false);
    return body;
  }, [endpoint, t]);

  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    void load().catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : t("platform.staticExportLoadFailed"));
    });
    return () => {
      cancelled = true;
    };
  }, [disabled, load, t]);

  function explain(body: ExportView, fallback: string): string {
    if (typeof body.retryAfterSeconds === "number") {
      return t("tools.staticExport.cooldown", { seconds: body.retryAfterSeconds });
    }
    return body.error ?? fallback;
  }

  async function post(action: "full" | "incremental" | "refresh" | "clear" | "enabled", extra?: { enabled: boolean }) {
    setBusy(true);
    setError("");
    setNotice("");
    setLog([]);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const message = t("tools.staticExport.responseUnavailable", { status: res.status });
      let body = await readStaticExportJson<ExportView>(res, message);
      if (res.status === 202 && body.jobId) {
        const job = await pollStaticExportJob(
          body.jobId,
          async () => {
            const status = await fetch(endpoint, { cache: "no-store" });
            const unavailable = t("tools.staticExport.responseUnavailable", { status: status.status });
            if (!status.ok) throw new Error(unavailable);
            return readStaticExportJson<{ job?: StaticExportJob | null }>(status, unavailable);
          },
          (job) => setLog(job.log),
          t("tools.staticExport.pollingUnavailable"),
        );
        body = { ok: job.state === "completed", error: job.error, log: job.log };
        setLog(job.log);
      }
      if (!res.ok || body.ok === false) {
        setError(explain(body, t("platform.staticExportFailed")));
        return;
      }
      if (action === "enabled") setNotice(t("platform.saved"));
      else if (action === "refresh") setNotice(t("tools.staticExport.refreshPagesDone"));
      else if (action === "clear") setNotice(body.removed ? t("tools.staticExport.deleted", { dir: t("tools.staticExport.thisWebsiteExport") }) : t("tools.staticExport.nothingToClear"));
      await load().catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("platform.staticExportFailed"));
    } finally {
      setBusy(false);
    }
  }

  const off = !view || view.installationEnabled === false || (view.installationRoot !== true && !enabled);
  const mode = view?.mode;

  return (
    <section className="jf-card">
      <div className="jf-card__head">
        <h2 className="jf-card__title">{t("platform.staticExport")}</h2>
      </div>
      <div className="jf-card__body jf-stack">
        <p className="jf-field__hint">{t("platform.staticExportIntro")}</p>
        {view ? (
          <div className="jf-row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
            {mode === "on-demand" ? (
              <span className="jf-badge jf-badge--ok">
                {t("tools.staticExport.onDemandBadge", { pages: view.onDemand?.pages ?? 0, stale: view.onDemand?.stale ?? 0 })}
              </span>
            ) : null}
            {view.lastRun ? (
              <span className="jf-badge jf-badge--info">
                {t("tools.staticExport.lastRun", {
                  date: new Date(view.lastRun.generatedAt).toLocaleString(),
                  mode: view.lastRun.mode,
                })}
              </span>
            ) : mode === "on-demand" ? null : (
              <span className="jf-badge jf-badge--warn">{t("tools.staticExport.neverRun")}</span>
            )}
          </div>
        ) : null}
        {view?.installationRoot ? (
          <p className="jf-field__hint">{t("platform.staticExportRootHint")}</p>
        ) : (
          <>
            <label className="jf-checkrow">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
                disabled={disabled || busy || !view}
              />
              <span>{t("tools.staticExport.siteEnabled")}</span>
            </label>
            <p className="jf-field__hint">{t("tools.staticExport.siteEnabledHint")}</p>
            <button
              className="jf-btn jf-btn--block"
              type="button"
              disabled={disabled || busy || !view || enabled === (view?.siteEnabled !== false)}
              onClick={() => void post("enabled", { enabled })}
            >
              {t("tools.staticExport.saveSettings")}
            </button>
          </>
        )}
        {error ? <div className="jf-alert jf-alert--error" role="alert">{error}</div> : null}
        {notice ? <div className="jf-alert jf-alert--success" role="status">{notice}</div> : null}
        <div className="jf-row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
          <button className="jf-btn jf-btn--primary" type="button" disabled={disabled || busy || off} onClick={() => void post("full")}>
            {busy ? t("tools.staticExport.exporting") : t("tools.staticExport.runFullExport")}
          </button>
          <button className="jf-btn jf-btn--ghost" type="button" disabled={disabled || busy || off || !view?.hasExport} onClick={() => void post("incremental")}>
            {t("tools.staticExport.runIncremental")}
          </button>
          {mode === "on-demand" ? (
            <button className="jf-btn jf-btn--ghost" type="button" disabled={disabled || busy || off} onClick={() => void post("refresh")}>
              {t("tools.staticExport.refreshPages")}
            </button>
          ) : null}
          <button
            className="jf-btn jf-btn--ghost"
            type="button"
            disabled={disabled || busy || !view?.hasExport}
            onClick={() => {
              if (!window.confirm(t("tools.staticExport.clearConfirm", { dir: t("tools.staticExport.thisWebsiteExport") }))) return;
              void post("clear");
            }}
          >
            {t("tools.staticExport.clearExport")}
          </button>
        </div>
        {log.length > 0 ? (
          <div className="jf-log">
            <p className="jf-log__label">{t("tools.staticExport.exportLogLabel")}</p>
            {log.map((line, index) => (
              <p key={index} className="jf-log__line">{line}</p>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
