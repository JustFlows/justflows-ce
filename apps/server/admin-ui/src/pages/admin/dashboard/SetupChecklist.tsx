// SPDX-License-Identifier: MIT
import { useEffect, useState } from "react";
import { Link } from "../../../admin-router";
import { Icon } from "../../../components/Icon";
import { Card } from "../../../components/ui/Card";
import { ProgressBar } from "../../../components/ui/ProgressBar";
import { useT } from "../../../i18n/I18nProvider";
import { initialJson } from "../../../ssr-data";

/** One checklist step as `/api/dashboard/setup` returns it. */
export interface SetupStep {
  id: string;
  done: boolean;
  href: string;
}

const ENDPOINT = "/api/dashboard/setup";

/** The steps a new site still needs, for administrators. Empty until loaded or when unavailable. */
export function useSetupSteps(): SetupStep[] {
  const [steps, setSteps] = useState<SetupStep[]>(() => initialJson<{ steps?: SetupStep[] }>(ENDPOINT)?.steps ?? []);
  useEffect(() => {
    let cancelled = false;
    fetch(ENDPOINT, { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<{ steps?: SetupStep[] }>) : { steps: [] }))
      .then((data) => {
        if (!cancelled) setSteps(Array.isArray(data.steps) ? data.steps : []);
      })
      .catch(() => {
        /** Keep what the server render showed. */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return steps;
}

/**
 * "Finish setting up your site": progress and one link per open step, as a
 * Home card. Renders nothing once every step is done. `onHide` lets an
 * administrator put it away; Home offers it back below.
 */
export function SetupChecklist({ steps, onHide }: { steps: SetupStep[]; onHide?: () => void }) {
  const { t } = useT();
  const done = steps.filter((step) => step.done).length;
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
          <li key={step.id} className={step.done ? "jf-setup__step jf-setup__step--done" : "jf-setup__step"}>
            <span className="jf-setup__mark" aria-hidden="true">
              {step.done ? <Icon name="check" size={12} /> : null}
            </span>
            <span className="jf-setup__label">
              {t(`home.setup.steps.${step.id}`)}
              {step.done ? <span className="jf-sr-only"> ({t("home.setup.doneLabel")})</span> : null}
            </span>
            {step.done ? null : (
              <Link className="jf-setup__go" to={step.href}>
                {t("home.setup.start")}
                <span className="jf-sr-only">: {t(`home.setup.steps.${step.id}`)}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
