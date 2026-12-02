// SPDX-License-Identifier: MIT
import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

/**
 * A modal question with one confirming and one cancelling button, the
 * admin's replacement for `window.confirm`. Focus starts on Cancel (the safe
 * choice), stays inside while it is open, Escape or a click outside cancels,
 * and focus returns to where it was when it closes.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  danger = false,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Style the confirming button as destructive. */
  danger?: boolean;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const cancel = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancel.current?.focus();
    return () => returnTo?.focus();
  }, [open]);

  if (!open) return null;

  /** Keep Tab inside the dialog; Escape cancels. */
  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key !== "Tab" || !panel.current) return;
    const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="jf-dialog" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      <div ref={panel} className="jf-dialog__panel" role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <h2 className="jf-dialog__title" id={titleId}>
          {title}
        </h2>
        <div className="jf-dialog__body">{children}</div>
        <div className="jf-dialog__actions">
          <button ref={cancel} type="button" className="jf-btn jf-btn--ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={danger ? "jf-btn jf-btn--danger" : "jf-btn jf-btn--primary"} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
