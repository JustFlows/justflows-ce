// SPDX-License-Identifier: MIT

/** How far along something is, such as "3 of 5 steps done". `label` is read out with the value. */
export function ProgressBar({ value, max, label }: { value: number; max: number; label: string }) {
  const safeMax = Math.max(max, 1);
  const clamped = Math.min(Math.max(value, 0), safeMax);
  return (
    <div
      className="jf-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={clamped}
    >
      <div className="jf-progress__fill" style={{ width: `${(clamped / safeMax) * 100}%` }} />
    </div>
  );
}
