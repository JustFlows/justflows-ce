// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { useT } from "../../../i18n/I18nProvider";
import { ConfirmDialog } from "@components/ui/ConfirmDialog";

export interface MoveLanguage {
  code: string;
  name: string;
}

interface MoveCounts {
  content: number;
  revisions: number;
  emailTemplates: number;
  headerOverrides: number;
  widgetOverrides: number;
  menus: number;
  accessScopes: number;
  contentTypeNames: number;
}

interface MoveConflict {
  kind: string;
  id: string;
  label: string;
  reason: "slug" | "translation" | "exists";
}

export interface MoveResult {
  from: string;
  to: string;
  dryRun: boolean;
  moved: MoveCounts;
  conflicts: MoveConflict[];
  conflictCount: number;
  sourceRemoved: boolean;
}

const COUNT_KEYS: (keyof MoveCounts)[] = [
  "content",
  "revisions",
  "emailTemplates",
  "headerOverrides",
  "widgetOverrides",
  "menus",
  "accessScopes",
  "contentTypeNames",
];

/**
 * Settings → Languages: move everything stored under one language to another
 * (for example `en` to `en-US`). "Check" runs a dry run that counts what would
 * move and lists what stays behind; only then can the move run.
 */
export function LanguageMoveCard({ languages, onMoved }: { languages: MoveLanguage[]; onMoved: () => Promise<void> | void }) {
  const { t } = useT();
  const [from, setFrom] = useState(languages[0]?.code ?? "");
  const [to, setTo] = useState(languages[1]?.code ?? "");
  const [removeSource, setRemoveSource] = useState(true);
  const [preview, setPreview] = useState<MoveResult | null>(null);
  const [result, setResult] = useState<MoveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Keep both pickers on real, different languages after the list changes. */
  useEffect(() => {
    const codes = languages.map((lang) => lang.code);
    const nextFrom = codes.includes(from) ? from : (codes[0] ?? "");
    const nextTo = codes.includes(to) && to !== nextFrom ? to : (codes.find((code) => code !== nextFrom) ?? "");
    if (nextFrom !== from) setFrom(nextFrom);
    if (nextTo !== to) setTo(nextTo);
  }, [languages, from, to]);

  function reset() {
    setPreview(null);
    setResult(null);
    setError(null);
  }

  async function request(dryRun: boolean): Promise<MoveResult | null> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/languages/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, dryRun, removeSource }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : t("languages.move.failed"));
        return null;
      }
      return data as MoveResult;
    } catch {
      setError(t("languages.move.failed"));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    setResult(null);
    setPreview(await request(true));
  }

  async function run() {
    setConfirming(false);
    const done = await request(false);
    if (!done) return;
    setPreview(null);
    setResult(done);
    await onMoved();
  }

  const shown = result ?? preview;
  const total = shown ? COUNT_KEYS.reduce((sum, key) => sum + shown.moved[key], 0) : 0;
  const canCheck = Boolean(from && to && from !== to) && !busy;

  return (
    <div className="jf-card">
      <div className="jf-card__head">
        <h2 className="jf-card__title">{t("languages.move.title")}</h2>
      </div>
      <div className="jf-card__body jf-grid">
        <p className="jf-field__hint">{t("languages.move.intro")}</p>
        <div className="jf-row" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="jf-field" style={{ minWidth: 180 }}>
            <label className="jf-field__label" htmlFor="jf-language-move-from">{t("languages.move.from")}</label>
            <select
              id="jf-language-move-from"
              className="jf-input"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                reset();
              }}
            >
              {languages.map((lang) => (
                <option key={lang.code} value={lang.code}>{`${lang.name} (${lang.code})`}</option>
              ))}
            </select>
          </div>
          <div className="jf-field" style={{ minWidth: 180 }}>
            <label className="jf-field__label" htmlFor="jf-language-move-to">{t("languages.move.to")}</label>
            <select
              id="jf-language-move-to"
              className="jf-input"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                reset();
              }}
            >
              {languages.filter((lang) => lang.code !== from).map((lang) => (
                <option key={lang.code} value={lang.code}>{`${lang.name} (${lang.code})`}</option>
              ))}
            </select>
          </div>
        </div>

        <label className="jf-checkrow">
          <input
            type="checkbox"
            checked={removeSource}
            onChange={(e) => {
              setRemoveSource(e.target.checked);
              setPreview(null);
            }}
          />
          <span>{t("languages.move.removeSource")}</span>
        </label>
        <p className="jf-field__hint">{t("languages.move.removeSourceHint")}</p>

        {error && <div className="jf-alert jf-alert--error" role="alert">{error}</div>}

        {shown && (
          <div className={result ? "jf-alert jf-alert--success" : "jf-alert jf-alert--info"} role="status">
            <strong>
              {result
                ? t("languages.move.resultTitle", { from: shown.from, to: shown.to })
                : t("languages.move.previewTitle", { from: shown.from, to: shown.to })}
            </strong>
            {total === 0 ? (
              <p>{t("languages.move.nothing")}</p>
            ) : (
              <ul>
                {COUNT_KEYS.filter((key) => shown.moved[key] > 0).map((key) => (
                  <li key={key}>{`${t(`languages.move.counts.${key}`)}: ${shown.moved[key]}`}</li>
                ))}
              </ul>
            )}
            {result && removeSource && (
              <p>
                {result.sourceRemoved
                  ? t("languages.move.sourceRemoved", { from: result.from })
                  : t("languages.move.sourceKept", { from: result.from })}
              </p>
            )}
          </div>
        )}

        {shown && shown.conflictCount > 0 && (
          <div className="jf-alert jf-alert--warning" role="status">
            <strong>{t("languages.move.conflictsTitle", { from: shown.from, count: shown.conflictCount })}</strong>
            <p>{t("languages.move.conflictsHint", { to: shown.to })}</p>
            <ul>
              {shown.conflicts.map((conflict) => (
                <li key={`${conflict.kind}:${conflict.id}`}>
                  {`${conflict.label} (${t(`languages.move.reason.${conflict.reason}`)})`}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="jf-row">
          <button className="jf-btn" onClick={() => void check()} disabled={!canCheck}>
            {t("languages.move.check")}
          </button>
          <button
            className="jf-btn jf-btn--primary"
            onClick={() => setConfirming(true)}
            disabled={!preview || busy || total === 0}
          >
            {t("languages.move.run")}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={t("languages.move.confirmTitle", { from, to })}
        confirmLabel={t("languages.move.run")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void run()}
        onCancel={() => setConfirming(false)}
        danger
      >
        <p>{t("languages.move.confirmBody", { from, to })}</p>
      </ConfirmDialog>
    </div>
  );
}
