// SPDX-License-Identifier: MIT
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "../../src/components/ui/ConfirmDialog";
import { Dialog } from "../../src/components/ui/Dialog";
import { FilterSelect } from "../../src/components/ui/FilterSelect";
import { SegmentedControl } from "../../src/components/ui/SegmentedControl";
import { SelectionBar } from "../../src/components/ui/SelectionBar";
import { Tabs } from "../../src/components/ui/Tabs";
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

function StatusTabs() {
  const [value, setValue] = useState<"all" | "draft" | "published">("all");
  return (
    <>
      <Tabs
        label="Status"
        value={value}
        onChange={setValue}
        panelId="panel"
        items={[
          { value: "all", label: "All", count: 3 },
          { value: "draft", label: "Drafts", count: 2 },
          { value: "published", label: "Published", count: 1 },
        ]}
      />
      <div id="panel" role="tabpanel" aria-label="Rows" />
    </>
  );
}

describe("Tabs", () => {
  it("shows counts, selects with arrows, Home and End, and points at its panel", async () => {
    const { container } = render(<StatusTabs />);
    const all = screen.getByRole("tab", { name: "All 3" });
    expect(all).toHaveAttribute("aria-selected", "true");
    expect(all).toHaveAttribute("aria-controls", "panel");
    fireEvent.keyDown(all, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Drafts 2" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("tab", { name: "Drafts 2" }), { key: "End" });
    expect(screen.getByRole("tab", { name: "Published 1" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Published 1" }), { key: "Home" });
    expect(screen.getByRole("tab", { name: "All 3" })).toHaveFocus();
    await expectNoCriticalAxe(container);
  });
});

describe("FilterSelect and SelectionBar", () => {
  it("labels the filter and reports the choice", () => {
    const onChange = vi.fn();
    render(<FilterSelect label="Written by" value="all" onChange={onChange} options={[{ value: "all", label: "Anyone" }, { value: "me", label: "Me" }]} />);
    fireEvent.change(screen.getByLabelText("Written by"), { target: { value: "me" } });
    expect(onChange).toHaveBeenCalledWith("me");
  });

  it("announces its status and clears", () => {
    const onClear = vi.fn();
    render(
      <SelectionBar summary="2 selected" onClear={onClear} clearLabel="Clear selection" status="2 entries changed.">
        <button type="button">Publish</button>
      </SelectionBar>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("2 entries changed.");
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onClear).toHaveBeenCalled();
  });
});

describe("Dialog and ConfirmDialog", () => {
  function Host({ wide = false }: { wide?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
        <Dialog open={open} title="A post" size={wide ? "wide" : "default"} onClose={() => setOpen(false)} actions={<button type="button">Done</button>}>
          <p>Body</p>
        </Dialog>
      </>
    );
  }

  it("is a labelled modal that takes focus, closes on Escape, and gives focus back", async () => {
    render(<Host wide />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "A post" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass("jf-dialog__panel--wide");
    expect(dialog).toHaveFocus();
    await expectNoCriticalAxe(document.body);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("keeps Tab inside", () => {
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const done = screen.getByRole("button", { name: "Done" });
    done.focus();
    fireEvent.keyDown(done, { key: "Tab" });
    expect(done).toHaveFocus();
  });

  it("starts a confirmation on Cancel, the safe choice", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog open title="Delete?" confirmLabel="Delete" cancelLabel="Cancel" onConfirm={onConfirm} onCancel={onCancel} danger>
        <p>Gone for good.</p>
      </ConfirmDialog>,
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Delete?" }), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
