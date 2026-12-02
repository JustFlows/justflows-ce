// SPDX-License-Identifier: MIT
import { useId, type ReactNode } from "react";

/**
 * A titled section of a screen (the existing `jf-card` look). `actions` sit at
 * the right of the title row; the title labels the section for screen readers.
 */
export function Card({
  title,
  actions,
  children,
  className,
  flush,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Let the body content reach the card edges (lists, frames). */
  flush?: boolean;
}) {
  const id = useId();
  return (
    <section className={className ? `jf-card ${className}` : "jf-card"} aria-labelledby={title ? `${id}-title` : undefined}>
      {title || actions ? (
        <div className="jf-card__head">
          {title ? (
            <h2 className="jf-card__title" id={`${id}-title`}>
              {title}
            </h2>
          ) : null}
          {actions}
        </div>
      ) : null}
      <div className={flush ? "jf-card__body jf-card__body--flush" : "jf-card__body"}>{children}</div>
    </section>
  );
}
