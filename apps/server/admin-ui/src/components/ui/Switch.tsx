// SPDX-License-Identifier: MIT
import { useId, type ReactNode } from "react";

/**
 * An on/off switch with its label, for settings that apply as soon as they
 * change (no Save button). Use a checkbox inside a form that is saved later.
 */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  hideHint,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  /** One line under the label that says what the switch changes. */
  hint?: ReactNode;
  /** Keep the hint for screen readers only, where space is tight (the sidebar). */
  hideHint?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className ? `jf-switchfield ${className}` : "jf-switchfield"}>
      <span className="jf-switchfield__text">
        <span className="jf-switchfield__label" id={`${id}-label`}>
          {label}
        </span>
        {hint ? (
          <span className={hideHint ? "jf-sr-only" : "jf-switchfield__hint"} id={`${id}-hint`}>
            {hint}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        role="switch"
        className="jf-switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}
