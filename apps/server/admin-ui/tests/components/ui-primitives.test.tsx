// SPDX-License-Identifier: MIT
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SegmentedControl } from "../../src/components/ui/SegmentedControl";
import { Switch } from "../../src/components/ui/Switch";
import { expectNoCriticalAxe } from "../helpers/a11y";

describe("Switch", () => {
  it("is a labelled switch that reports the new state", async () => {
    const onChange = vi.fn();
    const { container } = render(<Switch label="Developer mode" hint="Show technical screens" checked={false} onChange={onChange} />);
    const control = screen.getByRole("switch", { name: "Developer mode" });
    expect(control).toHaveAttribute("aria-checked", "false");
    expect(control).toHaveAccessibleDescription("Show technical screens");
    fireEvent.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
    await expectNoCriticalAxe(container);
  });

  it("does nothing while disabled", () => {
    const onChange = vi.fn();
    render(<Switch label="Off" checked onChange={onChange} disabled />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });
});

function Themes() {
  const [value, setValue] = useState<"system" | "light" | "dark">("system");
  return (
    <SegmentedControl
      label="Appearance"
      value={value}
      onChange={setValue}
      options={[
        { value: "system", label: "System", icon: "monitor" },
        { value: "light", label: "Light", icon: "sun" },
        { value: "dark", label: "Dark", icon: "moon" },
      ]}
    />
  );
}

describe("SegmentedControl", () => {
  it("selects with a click and moves selection and focus with the arrow keys", async () => {
    const { container } = render(<Themes />);
    expect(screen.getByRole("radiogroup", { name: "Appearance" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");

    fireEvent.keyDown(screen.getByRole("radio", { name: "Light" }), { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("radio", { name: "Dark" }), { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "System" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("tabindex", "0");
    await expectNoCriticalAxe(container);
  });
});
