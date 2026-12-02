// SPDX-License-Identifier: MIT
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TypeEditorLimitsFields from "../../src/components/TypeEditorLimitsFields";
import { CheckboxGroup } from "../../src/components/ui/CheckboxGroup";
import { expectNoCriticalAxe } from "../helpers/a11y";
import { render } from "../helpers/render";

afterEach(() => vi.unstubAllGlobals());

function json(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as Response);
}

function Harness({ onChange }: { onChange: (value: unknown) => void }) {
  const [value, setValue] = useState<{ allowedBlocks?: string[] | null; patternCategories?: string[] | null }>({});
  return (
    <TypeEditorLimitsFields
      value={value}
      onChange={(patch) => {
        const next = { ...value, ...patch };
        setValue(next);
        onChange(next);
      }}
    />
  );
}

describe("TypeEditorLimitsFields", () => {
  it("starts unlimited, then lists blocks by category when limited", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        String(url).startsWith("/api/blocks")
          ? json({ blocks: [{ type: "heading", title: "Heading", category: "Text" }, { type: "video", title: "Video", category: "Media" }] })
          : json({ patterns: [{ category: "heroes" }, { category: "sections" }] }),
      ),
    );
    const onChange = vi.fn();
    const { container } = render(<Harness onChange={onChange} />);
    const blocks = screen.getByRole("switch", { name: "Limit blocks" });
    expect(blocks).toHaveAttribute("aria-checked", "false");
    await waitFor(() => {
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
      expect(urls.some((url) => url === "/api/blocks")).toBe(true);
      expect(urls.some((url) => url.startsWith("/api/patterns"))).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(blocks);
    expect(onChange).toHaveBeenLastCalledWith({ allowedBlocks: ["heading", "video"] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Video" }));
    expect(onChange).toHaveBeenLastCalledWith({ allowedBlocks: ["heading"] });
    expect(screen.getByRole("group", { name: "Media" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Limit patterns" }));
    expect(onChange).toHaveBeenLastCalledWith({ allowedBlocks: ["heading"], patternCategories: ["heroes", "sections"] });
    await expectNoCriticalAxe(container);
  });
});

describe("CheckboxGroup", () => {
  it("keeps the checked values in option order", () => {
    const onChange = vi.fn();
    render(
      <CheckboxGroup
        legend="Blocks"
        options={[{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: "C" }]}
        value={["c"]}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "A" }));
    expect(onChange).toHaveBeenCalledWith(["a", "c"]);
  });
});
