// SPDX-License-Identifier: MIT
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { MenuList, type MenuAction } from "./Menu";

/** A button that opens a menu of actions, such as Create → New page, New post. */
export function MenuButton({
  label,
  menuLabel,
  actions,
  className = "jf-btn jf-btn--primary",
  icon,
  align = "end",
}: {
  label: string;
  menuLabel: string;
  actions: readonly MenuAction[];
  className?: string;
  icon?: ReactNode;
  /** Which edge of the button the menu lines up with. */
  align?: "start" | "end";
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) toggle.current?.focus();
  }, []);
  return (
    <span className="jf-menubutton">
      <button
        ref={toggle}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        disabled={actions.every((action) => action.disabled)}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {icon}
        {label}
      </button>
      {open ? <MenuList id={`${id}-menu`} label={menuLabel} actions={actions} onClose={close} className={`jf-menu--${align}`} /> : null}
    </span>
  );
}
