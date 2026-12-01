// SPDX-License-Identifier: MIT
import { useRef, type ReactNode } from "react";
import { Icon, type IconName } from "../Icon";

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
  /** Show only this icon; the label stays available to screen readers and as a tooltip. */
  icon?: IconName;
};

/**
 * One choice out of a few, shown side by side (System / Light / Dark, List /
 * Grid). Arrow keys move between options, as in a radio group.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  /** Accessible name of the whole group. */
  label: string;
  className?: string;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function move(from: number, step: number) {
    const to = (from + step + options.length) % options.length;
    const next = options[to];
    if (!next) return;
    onChange(next.value);
    buttons.current[to]?.focus();
  }

  return (
    <div className={className ? `jf-segmented ${className}` : "jf-segmented"} role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const selected = option.value === value;
        const content: ReactNode = option.icon ? (
          <>
            <Icon name={option.icon} size={15} />
            <span className="jf-sr-only">{option.label}</span>
          </>
        ) : (
          option.label
        );
        return (
          <button
            key={option.value}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            title={option.icon ? option.label : undefined}
            className={option.icon ? "jf-segmented__option jf-segmented__option--icon" : "jf-segmented__option"}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                move(index, 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                move(index, -1);
              }
            }}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
