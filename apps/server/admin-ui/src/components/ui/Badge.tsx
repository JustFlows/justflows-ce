// SPDX-License-Identifier: MIT
import type { ReactNode } from "react";

/** Status colours; meaning stays in the words, colour only reinforces it. */
export type BadgeTone = "neutral" | "ok" | "warn" | "error" | "info" | "published" | "archived";

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: "",
  ok: " jf-badge--ok",
  warn: " jf-badge--warn",
  error: " jf-badge--error",
  info: " jf-badge--info",
  published: " jf-badge--published",
  archived: " jf-badge--archived",
};

/** A short status label, such as Draft, Published or 2 waiting. */
export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`jf-badge${TONE_CLASS[tone]}`}>{children}</span>;
}
