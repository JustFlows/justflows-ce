// SPDX-License-Identifier: MIT
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { inserterOwnerFor, PageCanvas } from "../../../src/components/builder/BlockCanvas";
import { BuilderDragProvider } from "../../../src/components/builder/DragContext";
import type { BlockCatalogEntry } from "../../../src/components/builder/types";
import { render } from "../../helpers/render";

const section = { type: "core.section", title: "Section", category: "sections", source: "core", version: 1, supportsChildren: true } as BlockCatalogEntry;
const catalog = new Map([[section.type, section]]);

function renderCanvas() {
  return render(
    <BuilderDragProvider blocks={[]} catalog={catalog} onChange={vi.fn()} onSelect={vi.fn()}>
      <PageCanvas blocks={[]} catalog={catalog} selectedId={null} onSelect={vi.fn()} onChange={vi.fn()} showEmptyState={false} />
      <input aria-label="Title" />
    </BuilderDragProvider>,
  );
}

describe('"/" on the canvas', () => {
  it("opens the block list where the next block goes", () => {
    renderCanvas();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.keyDown(document.body, { key: "/" });
    expect(screen.getByRole("combobox")).toHaveFocus();
    expect(screen.getByRole("option", { name: /Section/ })).toBeInTheDocument();
  });

  it("stays a character while typing in a field, and ignores shortcuts with modifiers", () => {
    renderCanvas();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Title" }), { key: "/" });
    fireEvent.keyDown(document.body, { key: "/", metaKey: true });
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("inserterOwnerFor", () => {
  it("prefers the selected block's own slot, then its holder's, then the root", () => {
    document.body.innerHTML = `
      <div data-block-id="outer"><div data-block-id="leaf"></div><div data-add-slot="outer"></div></div>
      <div data-block-id="lone"></div>
      <div data-add-slot="root"></div>`;
    expect(inserterOwnerFor("outer", "root")).toBe("outer");
    expect(inserterOwnerFor("leaf", "root")).toBe("outer");
    expect(inserterOwnerFor("lone", "root")).toBe("root");
    expect(inserterOwnerFor(null, "root")).toBe("root");
    document.body.innerHTML = "";
  });
});
