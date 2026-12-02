// SPDX-License-Identifier: MIT
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A button that opens a small panel of controls (not a menu): the panel holds
 * fields and buttons and closes on Escape or a click outside, returning focus
 * to the button on Escape.
 */
export function Popover({
  trigger,
  triggerLabel,
  className,
  panelClassName,
  placement = "top",
  children,
}: {
  trigger: ReactNode;
  triggerLabel: string;
  className?: string;
  panelClassName?: string;
  /** Open above the button (sidebar footer) or below it. */
  placement?: "top" | "bottom";
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocument = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", onDocument);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocument);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={className ? `jf-popover ${className}` : "jf-popover"}>
      <button
        ref={button}
        type="button"
        className="jf-popover__trigger"
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </button>
      <div
        id={`${id}-panel`}
        role="dialog"
        aria-label={triggerLabel}
        className={`jf-popover__panel jf-popover__panel--${placement}${panelClassName ? ` ${panelClassName}` : ""}`}
        hidden={!open}
      >
        {children}
      </div>
    </div>
  );
}
