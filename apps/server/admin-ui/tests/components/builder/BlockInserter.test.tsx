// SPDX-License-Identifier: MIT
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BlockInserter, groupForInserter } from "../../../src/components/builder/BlockInserter";
import type { BlockCatalogEntry } from "../../../src/components/builder/types";
import { expectNoCriticalAxe } from "../../helpers/a11y";
import { render } from "../../helpers/render";

const entry = (type: string, title: string, category: string, source: "core" | "plugin" = "core"): BlockCatalogEntry =>
  ({ type, title, category, source, version: 1, supportsChildren: false }) as BlockCatalogEntry;

const catalog = [
  entry("core.heading", "Heading", "content"),
  entry("core.image", "Image", "media"),
  entry("core.gallery", "Image gallery", "media"),
  entry("justflows.shop/product", "Product", "commerce", "plugin"),
];

describe("BlockInserter", () => {
  it("groups core blocks by category and plugin blocks last", () => {
    expect(groupForInserter(catalog).map((group) => group.key)).toEqual(["content", "media", "plugins"]);
  });

  it("finds blocks by words, adds with Enter, and closes", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const { container } = render(<BlockInserter entries={catalog} onPick={onPick} onClose={onClose} />);
    const search = screen.getByRole("combobox");
    expect(search).toHaveFocus();
    expect(screen.getByRole("group", { name: "From your plugins" })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "ima gal" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith("core.gallery");
    expect(onClose).toHaveBeenCalled();
    await expectNoCriticalAxe(container);
  });

  it("moves with the arrow keys and says when nothing matches", () => {
    const onPick = vi.fn();
    render(<BlockInserter entries={catalog} onPick={onPick} onClose={vi.fn()} />);
    const search = screen.getByRole("combobox");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByRole("status")).toHaveTextContent("zzz");
  });
});
