// SPDX-License-Identifier: MIT
import { Link } from "../../../admin-router";
import { useT } from "../../../i18n/I18nProvider";
import { adminHref, attentionChecks, checkTitle, type SecurityCheck } from "./security-checks";

/** What the summary says: how many checks pass, and the most important one left with where to fix it. */
export function securitySummary(checks: readonly SecurityCheck[]): {
  tone: "ok" | "warn" | "error";
  passed: number;
  /** Checks with an answer: passing, warning or failing. */
  answered: number;
  left: number;
  next: SecurityCheck | null;
  fixHref: string | null;
} {
  const attention = attentionChecks(checks);
  const passed = checks.filter((check) => check.status === "pass").length;
  const next = attention[0] ?? null;
  return {
    tone: attention.some((check) => check.status === "fail") ? "error" : attention.length > 0 ? "warn" : "ok",
    passed,
    answered: passed + attention.length,
    left: attention.length,
    next,
    fixHref: next ? adminHref(next.href) : null,
  };
}

/** A ring that fills with the share of answered checks that pass. */
function ScoreRing({ passed, answered, label }: { passed: number; answered: number; label: string }) {
  const share = answered > 0 ? passed / answered : 1;
  const circumference = 2 * Math.PI * 26;
  return (
    <svg className="jf-secsummary__ring" viewBox="0 0 64 64" role="img" aria-label={label}>
      <circle className="jf-secsummary__track" cx="32" cy="32" r="26" />
      <circle
        className="jf-secsummary__fill"
        cx="32"
        cy="32"
        r="26"
        strokeDasharray={`${(share * circumference).toFixed(1)} ${circumference.toFixed(1)}`}
        transform="rotate(-90 32 32)"
      />
      <text x="32" y="37" textAnchor="middle" className="jf-secsummary__score" aria-hidden="true">
        {passed}/{answered}
      </text>
    </svg>
  );
}

/**
 * The plain answer at the top of Security: is my site safe? A ring of the
 * checks that pass, one sentence, and one Fix it for the most important
 * thing left. The full list of checks stays below it.
 */
export function SecuritySummary({ checks, checkedAt }: { checks: readonly SecurityCheck[]; checkedAt: string }) {
  const { t } = useT();
  const summary = securitySummary(checks);
  const nextTitle = summary.next ? t(checkTitle(summary.next.id)) : "";
  return (
    <section className={`jf-card jf-secsummary jf-secsummary--${summary.tone}`} aria-labelledby="jf-secsummary-title">
      <div className="jf-secsummary__body">
        <ScoreRing passed={summary.passed} answered={summary.answered} label={t("security.summary.score", { passed: summary.passed, total: summary.answered })} />
        <div className="jf-secsummary__text">
          <h2 className="jf-secsummary__title" id="jf-secsummary-title">
            {summary.tone === "error" ? t("security.summary.attention") : t("security.summary.protected")}
          </h2>
          <p className="jf-secsummary__line">
            {summary.left === 0
              ? t("security.summary.allClear")
              : summary.left === 1
                ? t("security.summary.oneLeft", { check: nextTitle })
                : t("security.summary.moreLeft", { count: summary.left, check: nextTitle })}
          </p>
          <p className="jf-secsummary__checked">{checkedAt}</p>
        </div>
        {summary.fixHref && (
          <Link className="jf-btn jf-btn--primary" to={summary.fixHref}>
            {t("security.summary.fixIt")}
            <span className="jf-sr-only">: {nextTitle}</span>
          </Link>
        )}
      </div>
    </section>
  );
}
