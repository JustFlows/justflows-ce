// SPDX-License-Identifier: MIT
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NavGlyph, lineIconFor } from "../../src/components/Icon";

describe("plugin menu icons", () => {
  it("draws line icons for names, common emoji (with or without the emoji mark) and known words", () => {
    expect(lineIconFor("calendar")).toBe("calendar");
    expect(lineIconFor("📅")).toBe("calendar");
    expect(lineIconFor("🗒️")).toBe("list");
    expect(lineIconFor("🛡️")).toBe("shield");
    expect(lineIconFor("💬")).toBe("chat");
    expect(lineIconFor("files")).toBe("folder");
    expect(lineIconFor("🦄")).toBeNull();
  });

  it("keeps an unknown emoji and a plugin's own image as declared", () => {
    const { container, rerender } = render(<NavGlyph icon="📁" />);
    expect(container.querySelector("svg")).not.toBeNull();
    rerender(<NavGlyph icon="🦄" />);
    expect(container.textContent).toBe("🦄");
    rerender(<NavGlyph icon="/ext/acme.x/admin/logo.png" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/ext/acme.x/admin/logo.png");
  });
});
