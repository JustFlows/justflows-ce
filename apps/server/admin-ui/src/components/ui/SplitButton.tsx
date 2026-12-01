// SPDX-License-Identifier: MIT
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../Icon";

export type SplitAction = { id: string; label: string; onSelect: () => void; disabled?: boolean; danger?: boolean };

/**
 * One main action with related ones in a menu: Publish, then Save as draft,
 * Schedule, Unpublish. The menu follows the WAI-ARIA menu button pattern:
 * arrow keys move, Enter chooses, Escape closes and returns focus.
 */
export function SplitButton({
  label,
  onClick,
  disabled,
  menuLabel,
  actions,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Accessible name of the menu button, such as "More publishing options". */
  menuLabel: string;
  actions: readonly SplitAction[];
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = actions.filter((action) => !action.disabled);

  useEffect(() => {
    if (!open) return;
    items.current.find(Boolean)?.focus();
    const onDocument = (event: MouseEvent) => {
      const root = toggle.current?.parentElement;
      if (root && !root.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocument);
    return () => document.removeEventListener("mousedown", onDocument);
  }, [open]);

  function close(focusToggle = true) {
    setOpen(false);
    if (focusToggle) toggle.current?.focus();
  }

  function move(from: number, step: number) {
    const list = items.current.filter(Boolean) as HTMLButtonElement[];
    if (list.length === 0) return;
    list[(from + step + list.length) % list.length]?.focus();
  }

  return (
    <span className="jf-split-btn">
      <button type="button" className="jf-btn jf-btn--primary jf-split-btn__main" disabled={disabled} onClick={onClick}>
        {label}
      </button>
      <button
        ref={toggle}
        type="button"
        className="jf-btn jf-btn--primary jf-split-btn__toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={`${id}-menu`}
        aria-label={menuLabel}
        disabled={disabled || enabled.length === 0}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Icon name="chevron" size={14} />
      </button>
      {open ? (
        <div className="jf-split-btn__menu" role="menu" id={`${id}-menu`} aria-label={menuLabel}>
          {enabled.map((action, index) => (
            <button
              key={action.id}
              ref={(element) => {
                items.current[index] = element;
              }}
              type="button"
              role="menuitem"
              className={action.danger ? "jf-split-btn__item jf-split-btn__item--danger" : "jf-split-btn__item"}
              onClick={() => {
                close(false);
                action.onSelect();
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  move(index, 1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  move(index, -1);
                } else if (event.key === "Escape" || event.key === "Tab") {
                  if (event.key === "Escape") event.preventDefault();
                  close(event.key === "Escape");
                }
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
