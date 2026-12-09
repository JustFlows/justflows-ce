// SPDX-License-Identifier: MIT
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ContentTypeSettingsFields from "../../src/components/ContentTypeSettingsFields";
import IndexingField from "../../src/components/IndexingField";
import { render } from "../helpers/render";

afterEach(() => vi.unstubAllGlobals());

/** Search engine indexing works like the cache policy: a type default, and an entry override. */
describe("search engine indexing", () => {
  it("lets an entry follow its type, or choose Index or Don't index", () => {
    const onChange = vi.fn();
    render(<IndexingField id="ix" value={null} typeDefault="noindex" disabled={false} onChange={onChange} />);
    const select = screen.getByLabelText("Search engine indexing") as HTMLSelectElement;
    expect(select.value).toBe("inherit");
    expect(screen.getByRole("option", { name: "Use content type default (Don’t index)" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "index" } });
    expect(onChange).toHaveBeenLastCalledWith("index");
    fireEvent.change(select, { target: { value: "noindex" } });
    expect(onChange).toHaveBeenLastCalledWith("noindex");
    fireEvent.change(select, { target: { value: "inherit" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("sets the type default on the content type screen", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({ blocks: [], patterns: [] }) } as Response)));
    const onChange = vi.fn();
    render(<ContentTypeSettingsFields slug="post" settings={{}} onChange={onChange} />);
    const select = screen.getByLabelText("Search engine indexing") as HTMLSelectElement;
    expect(select.value).toBe("index");
    fireEvent.change(select, { target: { value: "noindex" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ indexing: "noindex" }));
  });

  it("keeps account pages at Don't index", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({ blocks: [], patterns: [] }) } as Response)));
    render(<ContentTypeSettingsFields slug="account" settings={{ indexing: "index" }} onChange={vi.fn()} />);
    const select = screen.getByLabelText("Search engine indexing") as HTMLSelectElement;
    expect(select.value).toBe("noindex");
    expect(select.disabled).toBe(true);
  });
});
