// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { Link } from "../../../admin-router";
import { Icon } from "../../../components/Icon";
import { Card } from "../../../components/ui/Card";
import { ProgressBar } from "../../../components/ui/ProgressBar";
import { useT } from "../../../i18n/I18nProvider";
import { initialJson } from "../../../ssr-data";
import { localizedLabel, type LocalizedLabel } from "../../../config/admin-nav";
import { usePluginRouteAnswers } from "../../../lib/use-plugin-route-answers";
import { RetryNote } from "./AttentionList";

/** A core step as `/api/dashboard/setup` returns it; the admin owns its wording. */
interface CoreStep {
  id: string;
  done: boolean;
  href: string;
}

/** A step an active plugin adds, with its own label and status route. */
interface PluginStep {
  pluginId: string;
  id: string;
  label: LocalizedLabel;
  href: string;
  statusUrl: string;
}

/** A step the active theme adds; themes report no progress, so an administrator marks it done. */
interface ThemeStep {
  themeId: string;
  id: string;
  label: LocalizedLabel;
  href: string;
  done: boolean;
}

/** One row of the checklist, core, plugin or theme, ready to show. */
export interface SetupStep {
  key: string;
  label: string;
  done: boolean;
  href: string;
  /** Theme steps only: mark it done by hand. */
  markDone?: () => void;
}

type SetupBody = { steps?: CoreStep[]; pluginSteps?: PluginStep[]; themeSteps?: ThemeStep[] };

const ENDPOINT = "/api/dashboard/setup";

/**
 * The steps a new site still needs, for administrators: core steps first,
 * then steps active plugins add. A plugin step is done when its own status
 * route says `{ done: true }`; until then, or when that route fails, it is
 * open. `failed` says the checklist itself could not be loaded.
 */
export function useSetupSteps(): { steps: SetupStep[]; failed: boolean; retry: () => void } {
  const { t, locale } = useT();
  const [body, setBody] = useState<SetupBody>(() => initialJson<SetupBody>(ENDPOINT) ?? {});
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch(ENDPOINT, { headers: { Accept: "application/json" } })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<SetupBody>;
      })
      .then((data) => {
        if (cancelled) return;
        setBody(data);
        setFailed(false);
      })
      .catch(() => {
        /** Keep what the server render showed. */
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);
  const pluginSteps = Array.isArray(body.pluginSteps) ? body.pluginSteps.filter((step) => PLUGIN_STATUS_URL.test(step.statusUrl)) : [];
  /** Tick a theme step off at once; the server's answer replaces the list, and a failure puts it back. */
  const markThemeStep = (id: string) => {
    setBody((current) => ({ ...current, themeSteps: current.themeSteps?.map((step) => (step.id === id ? { ...step, done: true } : step)) }));
    fetch(`${ENDPOINT}/theme-steps/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ done: true }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<{ themeSteps?: ThemeStep[] }>;
      })
      .then((data) => {
        if (Array.isArray(data.themeSteps)) setBody((current) => ({ ...current, themeSteps: data.themeSteps }));
      })
      .catch(() => {
        setBody((current) => ({ ...current, themeSteps: current.themeSteps?.map((step) => (step.id === id ? { ...step, done: false } : step)) }));
      });
  };
  const themeSteps = Array.isArray(body.themeSteps) ? body.themeSteps.filter((step) => /^\/admin\//.test(step.href)) : [];
  const done = usePluginRouteAnswers(
    pluginSteps.map((step) => step.statusUrl),
    (answer) => ((answer as { done?: unknown } | null)?.done === true ? true : null),
  );
  const steps = [
    ...(Array.isArray(body.steps) ? body.steps : []).map((step) => ({
      key: step.id,
      label: t(`home.setup.steps.${step.id}`),
      done: step.done,
      href: step.href,
    })),
    ...pluginSteps.map((step) => ({
      key: `${step.pluginId}:${step.id}`,
      label: localizedLabel(step.label, locale),
      done: done[step.statusUrl] === true,
      href: step.href,
    })),
    ...themeSteps.map((step) => ({
      key: `theme:${step.themeId}:${step.id}`,
      label: localizedLabel(step.label, locale),
      done: step.done,
      href: step.href,
      markDone: () => markThemeStep(step.id),
    })),
  ];
  return { steps, failed, retry: () => setAttempt((n) => n + 1) };
}

/** A status route the server built: the plugin's own API namespace or `/ext/<id>/…`, plain segments only. */
const PLUGIN_STATUS_URL = /^\/(?:api\/[a-z][a-z0-9-]{0,39}|ext\/[a-z0-9.-]+)(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+$/;

/**
 * "Finish setting up your site": progress and one link per open step, as a
 * Home card. Renders nothing once every step is done. `onHide` lets an
 * administrator put it away; Home offers it back below. When the steps could
 * not be loaded it says so, with Try again.
 */
export function SetupChecklist({
  steps,
  onHide,
  failed = false,
  onRetry,
}: {
  steps: SetupStep[];
  onHide?: () => void;
  failed?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useT();
  const done = steps.filter((step) => step.done).length;
  if (steps.length === 0 && failed && onRetry) {
    return (
      <Card className="jf-setup" title={t("home.setup.title")}>
        <RetryNote message={t("home.setup.failed")} onRetry={onRetry} />
      </Card>
    );
  }
  if (steps.length === 0 || done === steps.length) return null;
  const progress = t("home.setup.progress", { done, total: steps.length });
  return (
    <Card
      className="jf-setup"
      title={t("home.setup.title")}
      actions={
        <span className="jf-setup__actions">
          <span className="jf-setup__count">{progress}</span>
          {onHide && (
            <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm" onClick={onHide}>
              {t("home.setup.hide")}
            </button>
          )}
        </span>
      }
    >
      <ProgressBar value={done} max={steps.length} label={progress} />
      <ul className="jf-setup__steps">
        {steps.map((step) => (
          <li key={step.key} className={step.done ? "jf-setup__step jf-setup__step--done" : "jf-setup__step"}>
            <span className="jf-setup__mark" aria-hidden="true">
              {step.done ? <Icon name="check" size={12} /> : null}
            </span>
            <span className="jf-setup__label">
              {step.label}
              {step.done ? <span className="jf-sr-only"> ({t("home.setup.doneLabel")})</span> : null}
            </span>
            {step.done ? null : (
              <span className="jf-setup__acts">
                {step.markDone ? (
                  <button type="button" className="jf-btn jf-btn--quiet jf-btn--sm" onClick={step.markDone}>
                    {t("home.setup.markDone")}
                    <span className="jf-sr-only">: {step.label}</span>
                  </button>
                ) : null}
                <Link className="jf-setup__go" to={step.href}>
                  {t("home.setup.start")}
                  <span className="jf-sr-only">: {step.label}</span>
                </Link>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
