// SPDX-License-Identifier: MIT
import { useId } from "react";

export type FilterOption<T extends string> = { value: T; label: string };

/**
 * A compact labelled filter ("Language: All"), styled as a chip. Highlighted
 * while it is set to anything but its first option, which means "no filter".
 */
export function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly FilterOption<T>[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  const active = options.length > 0 && value !== options[0]!.value;
  return (
    <span className={active ? "jf-filterselect jf-filterselect--active" : "jf-filterselect"}>
      <label htmlFor={id} className="jf-filterselect__label">
        {label}
      </label>
      <select id={id} className="jf-filterselect__select" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
