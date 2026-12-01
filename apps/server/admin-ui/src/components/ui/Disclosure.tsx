// SPDX-License-Identifier: MIT
import { useId, useState, type ReactNode } from "react";
import { Icon } from "../Icon";

/**
 * A titled section that opens and closes, for settings people need only
 * sometimes ("Advanced"). `summary` shows next to the title while closed,
 * such as the current value, so a closed section still says what it holds.
 */
export function Disclosure({
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  title: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={open ? "jf-disclosure jf-disclosure--open" : "jf-disclosure"}>
      <h3 className="jf-disclosure__heading">
        <button type="button" className="jf-disclosure__toggle" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setOpen((value) => !value)}>
          <span className="jf-disclosure__title">{title}</span>
          {!open && summary ? <span className="jf-disclosure__summary">{summary}</span> : null}
          <Icon name="chevron" size={16} className="jf-disclosure__chevron" />
        </button>
      </h3>
      <div id={`${id}-body`} className="jf-disclosure__body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
