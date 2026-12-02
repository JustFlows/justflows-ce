// SPDX-License-Identifier: MIT
import { useRef, type ReactNode } from "react";

export type TabItem<T extends string> = {
  value: T;
  label: ReactNode;
  /** Shown after the label, such as how many entries the tab holds. */
  count?: number;
};

/**
 * A row of tabs that switch what one panel shows (status filters, editor
 * sections). Arrow keys, Home and End move between tabs, as in WAI-ARIA tabs.
 * Pass `panelId` so each tab points at the panel it controls.
 */
export function Tabs<T extends string>({
  value,
  items,
  onChange,
  label,
  panelId,
  className,
}: {
  value: T;
  items: readonly TabItem<T>[];
  onChange: (value: T) => void;
  label: string;
  panelId?: string;
  className?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function focusAt(index: number) {
    const next = items[(index + items.length) % items.length];
    if (!next) return;
    onChange(next.value);
    buttons.current[(index + items.length) % items.length]?.focus();
  }

  return (
    <div className={className ? `jf-tabsbar ${className}` : "jf-tabsbar"} role="tablist" aria-label={label}>
      {items.map((item, index) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            className="jf-tabsbar__tab"
            onClick={() => onChange(item.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                focusAt(index + 1);
              } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                focusAt(index - 1);
              } else if (event.key === "Home") {
                event.preventDefault();
                focusAt(0);
              } else if (event.key === "End") {
                event.preventDefault();
                focusAt(items.length - 1);
              }
            }}
          >
            {item.label}
            {item.count !== undefined ? (
              <>
                {" "}
                <span className="jf-tabsbar__count">{item.count}</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
