// SPDX-License-Identifier: MIT
import { useEffect, useRef, type ReactNode } from "react";
import { NavGlyph } from "../Icon";

export type MenuAction = {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** A line-icon name or emoji shown before the label. */
  icon?: string;
};

/**
 * The open list of a menu button (WAI-ARIA menu): focus starts on the first
 * item, arrow keys move, Enter chooses, Escape closes and hands focus back.
 * Shared by SplitButton and MenuButton so every menu behaves the same.
 */
export function MenuList({
  id,
  label,
  actions,
  onClose,
  className,
  footer,
}: {
  id: string;
  label: string;
  actions: readonly MenuAction[];
  /** `restoreFocus`: Escape returns focus to the button; choosing or Tab does not. */
  onClose: (restoreFocus: boolean) => void;
  className?: string;
  footer?: ReactNode;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = actions.filter((action) => !action.disabled);

  useEffect(() => {
    items.current.find(Boolean)?.focus();
    const onDocument = (event: MouseEvent) => {
      const parent = root.current?.parentElement;
      if (parent && !parent.contains(event.target as Node)) onClose(false);
    };
    document.addEventListener("mousedown", onDocument);
    return () => document.removeEventListener("mousedown", onDocument);
  }, [onClose]);

  function move(from: number, step: number) {
    const list = items.current.filter(Boolean) as HTMLButtonElement[];
    if (list.length) list[(from + step + list.length) % list.length]?.focus();
  }

  return (
    <div ref={root} className={className ? `jf-menu ${className}` : "jf-menu"} role="menu" id={id} aria-label={label}>
      {enabled.map((action, index) => (
        <button
          key={action.id}
          ref={(element) => {
            items.current[index] = element;
          }}
          type="button"
          role="menuitem"
          className={action.danger ? "jf-menu__item jf-menu__item--danger" : "jf-menu__item"}
          onClick={() => {
            onClose(false);
            action.onSelect();
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              move(index, 1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              move(index, -1);
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose(true);
            } else if (event.key === "Tab") {
              onClose(false);
            }
          }}
        >
          {action.icon ? <NavGlyph icon={action.icon} className="jf-menu__icon" /> : null}
          {action.label}
        </button>
      ))}
      {footer}
    </div>
  );
}
