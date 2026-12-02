// SPDX-License-Identifier: MIT
import type { ReactNode } from "react";

/**
 * Shown while rows are selected: how many, what can be done with them, and a
 * way to clear the selection. `status` announces progress and results.
 */
export function SelectionBar({
  summary,
  children,
  onClear,
  clearLabel,
  status,
}: {
  summary: ReactNode;
  children: ReactNode;
  onClear: () => void;
  clearLabel: string;
  status?: ReactNode;
}) {
  return (
    <div className="jf-selectionbar">
      <span className="jf-selectionbar__summary">{summary}</span>
      <span className="jf-selectionbar__actions">{children}</span>
      <button type="button" className="jf-selectionbar__clear" onClick={onClear}>
        {clearLabel}
      </button>
      <span className="jf-selectionbar__status" role="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}
