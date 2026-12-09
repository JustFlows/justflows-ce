// SPDX-License-Identifier: MIT
import { useRef, type ReactNode } from "react";
import { Dialog } from "./Dialog";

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
  const cancel = useRef<HTMLButtonElement | null>(null);
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      initialFocus={cancel}
      actions={
        <>
          <button ref={cancel} type="button" className="jf-btn jf-btn--ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className={danger ? "jf-btn jf-btn--danger" : "jf-btn jf-btn--primary"} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
