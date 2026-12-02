// SPDX-License-Identifier: MIT

import { LocalizedTextSchema, type LocalizedText } from "@justflows/sdk";
import { getSiteSetting, setSiteSetting } from "../settings/site-settings.js";

/** Site setting holding the theme steps an administrator marked as done, as `<theme id>:<step id>`. */
export const THEME_STEPS_DONE_KEY = "setup.themeStepsDone";

/** At most this many theme steps, and this many remembered done marks per site. */
const MAX_THEME_STEPS = 3;
/** How many declared entries are looked at to find those three. */
const MAX_DECLARED = 20;
const MAX_DONE_MARKS = 60;

const STEP_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** An admin page below `/admin`, such as `menus` or `themes/customize`, with an optional plain query. */
const ADMIN_PATH_RE = /^[a-z0-9]+(?:[-/][a-z0-9]+)*(?:\?[a-z0-9_.-]+=[a-z0-9_.-]*(?:&[a-z0-9_.-]+=[a-z0-9_.-]*)*)?$/;

/** A step the active theme adds to Home's setup checklist. */
export interface ThemeSetupStep {
  themeId: string;
  id: string;
  label: LocalizedText;
  /** The admin page that does it. */
  href: string;
  /** Themes have no routes to report progress, so an administrator marks the step done. */
  done: boolean;
}

/**
 * The setup steps a theme manifest declares (`setupSteps`), re-checked: the
 * first three valid ones, each with an id, a label and an admin page to open.
 * Anything malformed is left out rather than failing the checklist.
 */
export function themeSetupStepsFromManifest(manifest: Record<string, unknown> | null | undefined): Array<{ id: string; label: LocalizedText; href: string }> {
  const raw = manifest?.setupSteps;
  if (!Array.isArray(raw)) return [];
  const out: Array<{ id: string; label: LocalizedText; href: string }> = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, MAX_DECLARED)) {
    if (out.length === MAX_THEME_STEPS) break;
    if (!entry || typeof entry !== "object") continue;
    const step = entry as Record<string, unknown>;
    const id = typeof step.id === "string" ? step.id : "";
    const path = typeof step.path === "string" ? step.path.replace(/^\/+/, "") : "";
    const label = LocalizedTextSchema.safeParse(step.label);
    if (id.length > 40 || !STEP_ID_RE.test(id) || seen.has(id) || !label.success || path.length > 120 || !ADMIN_PATH_RE.test(path)) continue;
    seen.add(id);
    out.push({ id, label: label.data, href: `/admin/${path}` });
  }
  return out;
}

async function doneMarks(siteId: string): Promise<string[]> {
  const stored = await getSiteSetting<unknown>(siteId, THEME_STEPS_DONE_KEY).catch(() => null);
  return Array.isArray(stored) ? stored.filter((mark): mark is string => typeof mark === "string") : [];
}

/** The active theme's setup steps with whether each was marked done on this site. */
export async function loadThemeSetupSteps(
  siteId: string,
  theme: { theme_id: string; manifest?: Record<string, unknown> | null } | null,
): Promise<ThemeSetupStep[]> {
  if (!theme) return [];
  const steps = themeSetupStepsFromManifest(theme.manifest);
  if (steps.length === 0) return [];
  const done = new Set(await doneMarks(siteId));
  return steps.map((step) => ({ themeId: theme.theme_id, ...step, done: done.has(`${theme.theme_id}:${step.id}`) }));
}

/**
 * Mark one of the active theme's steps done, or open again. False when the
 * active theme has no such step, so a request cannot store arbitrary marks.
 */
export async function setThemeStepDone(
  siteId: string,
  theme: { theme_id: string; manifest?: Record<string, unknown> | null } | null,
  stepId: string,
  done: boolean,
): Promise<boolean> {
  if (!theme || !themeSetupStepsFromManifest(theme.manifest).some((step) => step.id === stepId)) return false;
  const mark = `${theme.theme_id}:${stepId}`;
  const marks = (await doneMarks(siteId)).filter((existing) => existing !== mark);
  if (done) marks.push(mark);
  await setSiteSetting(siteId, THEME_STEPS_DONE_KEY, marks.slice(-MAX_DONE_MARKS));
  return true;
}
