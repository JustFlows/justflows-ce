// SPDX-License-Identifier: MIT
import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";

/**
 * A modal panel with a title, content and optional actions. Focus moves into
 * it when it opens (to `initialFocus`, else the panel), stays inside while it
 * is open, Escape or a click outside closes it, and focus returns to where it
 * was when it closes. `size="wide"` is for reading, such as a full post.
 */
export function Dialog({
  open,
  title,
  children,
  actions,
  onClose,
  initialFocus,
  size = "default",
  className,
}: {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  /** Buttons along the bottom, such as Cancel and Confirm. */
  actions?: ReactNode;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  size?: "default" | "wide";
  className?: string;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (initialFocus?.current ?? panel.current)?.focus();
    return () => returnTo?.focus();
    /** Focus moves once per opening, not when the caller passes a new ref object. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  /** Keep Tab inside the dialog; Escape closes it. */
  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab" || !panel.current) return;
    const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const classes = ["jf-dialog__panel", size === "wide" ? "jf-dialog__panel--wide" : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <div className="jf-dialog" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={panel} className={classes} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 className="jf-dialog__title" id={titleId}>
          {title}
        </h2>
        <div className="jf-dialog__body">{children}</div>
        {actions ? <div className="jf-dialog__actions">{actions}</div> : null}
      </div>
    </div>
  );
}
