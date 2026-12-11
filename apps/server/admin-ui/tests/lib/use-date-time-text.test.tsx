// SPDX-License-Identifier: MIT
import { act, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatUtcDateTime, useDateTimeText } from "../../src/lib/use-date-time-text";

const VALUE = "2026-01-31T14:05:09Z";

function When({ value }: { value: string | null }) {
  const format = useDateTimeText();
  return <span data-testid="when">{format(value)}</span>;
}

describe("useDateTimeText", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes the same UTC text on the server whatever its time zone", () => {
    expect(renderToString(<When value={VALUE} />)).toContain("2026-01-31 14:05 UTC");
    expect(formatUtcDateTime(new Date(VALUE))).toBe("2026-01-31 14:05 UTC");
  });

  it("hydrates server HTML without a mismatch, then shows local time", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<When value={VALUE} />);
    document.body.appendChild(container);
    const recoverable = vi.fn();
    await act(async () => {
      hydrateRoot(container, <When value={VALUE} />, { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    expect(container.textContent).toBe(new Date(VALUE).toLocaleString());
    container.remove();
  });

  it("shows local time at once on a page opened inside the admin", () => {
    render(<When value={VALUE} />);
    expect(screen.getByTestId("when").textContent).toBe(new Date(VALUE).toLocaleString());
  });

  it("keeps the dash for a missing date and the raw text for an unreadable one", () => {
    render(
      <>
        <When value={null} />
        <When value="not a date" />
      </>,
    );
    expect(screen.getAllByTestId("when").map((el) => el.textContent)).toEqual(["—", "not a date"]);
  });
});
