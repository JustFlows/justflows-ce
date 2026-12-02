// SPDX-License-Identifier: MIT
import { fireEvent, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { MobileTabBar } from "../../src/components/MobileTabBar";
import { expectNoCriticalAxe } from "../helpers/a11y";
import { render } from "../helpers/render";

describe("MobileTabBar", () => {
  it("links to sections, marks the current one, and runs button tabs", async () => {
    const create = vi.fn();
    const { container } = render(
      <MemoryRouter>
        <MobileTabBar
          tabs={[
            { key: "home", label: "Home", icon: "home", to: "/admin", active: false },
            { key: "content", label: "Content", icon: "file", to: "/admin/content", active: true },
            { key: "create", label: "Create", icon: "plus", onSelect: create },
          ]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Content" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(create).toHaveBeenCalled();
    await expectNoCriticalAxe(container);
  });
});
