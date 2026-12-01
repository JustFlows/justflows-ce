// SPDX-License-Identifier: MIT
import { useCallback, useId, useRef, useState } from "react";
import { Icon } from "../Icon";
import { MenuList, type MenuAction } from "./Menu";

export type SplitAction = MenuAction;

/**
 * One main action with related ones in a menu: Publish, then Save as draft,
 * Schedule, Unpublish. The menu is the shared `MenuList`.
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
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) toggle.current?.focus();
  }, []);
  const enabled = actions.filter((action) => !action.disabled);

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
        aria-controls={open ? `${id}-menu` : undefined}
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
      {open ? <MenuList id={`${id}-menu`} label={menuLabel} actions={actions} onClose={close} className="jf-menu--end" /> : null}
    </span>
  );
}
