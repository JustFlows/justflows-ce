// SPDX-License-Identifier: MIT
import { useId, type ReactNode } from "react";

export type CheckboxOption = { value: string; label: string; group?: string };

/**
 * Several on/off choices under one label, optionally in groups ("Text",
 * "Media"…). `value` lists the checked options in the order of `options`.
 */
export function CheckboxGroup({
  legend,
  hint,
  options,
  value,
  onChange,
}: {
  legend: ReactNode;
  hint?: ReactNode;
  options: readonly CheckboxOption[];
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const id = useId();
  const checked = new Set(value);
  const groups = new Map<string, CheckboxOption[]>();
  for (const option of options) {
    const key = option.group ?? "";
    groups.set(key, [...(groups.get(key) ?? []), option]);
  }
  const toggle = (option: string, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(option);
    else next.delete(option);
    onChange(options.map((entry) => entry.value).filter((entry) => next.has(entry)));
  };
  return (
    <fieldset className="jf-checkgroup" aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend className="jf-field__label">{legend}</legend>
      {hint ? (
        <span className="jf-field__hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {[...groups.entries()].map(([group, entries]) => (
        <div key={group || "_"} className="jf-checkgroup__group" role={group ? "group" : undefined} aria-label={group || undefined}>
          {group ? <span className="jf-checkgroup__title" aria-hidden="true">{group}</span> : null}
          <div className="jf-checkgroup__items">
            {entries.map((option) => (
              <label key={option.value} className="jf-checkgroup__item">
                <input type="checkbox" checked={checked.has(option.value)} onChange={(event) => toggle(option.value, event.target.checked)} />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}
