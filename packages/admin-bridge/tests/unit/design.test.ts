// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from "vitest";
import { accordionSection, applySurface, createAccordionMemory, createAdminBridge, inSidebar, syncHostDesign } from "../../src/index.js";

afterEach(() => {
  document.documentElement.removeAttribute("data-jf-surface");
  document.documentElement.removeAttribute("data-jf-theme");
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("surface and design", () => {
  it("marks the sidebar surface and adds the shared styles once", () => {
    applySurface("sidebar");
    applySurface("sidebar");
    expect(inSidebar()).toBe(true);
    expect(document.querySelectorAll("#jf-admin-bridge-styles")).toHaveLength(1);
    applySurface(undefined);
    expect(inSidebar()).toBe(false);
  });

  it("flattens cards and stacks in the sidebar so sections are the only structure", () => {
    applySurface("sidebar");
    const css = document.getElementById("jf-admin-bridge-styles")!.textContent ?? "";
    expect(css).toContain('html[data-jf-surface="sidebar"] .jf-card { border: 0;');
    expect(css).toContain('html[data-jf-surface="sidebar"] .jf-stack { padding: 0; }');
  });

  it("follows the context's scheme, and the system when it is empty", () => {
    syncHostDesign("dark");
    expect(document.documentElement.getAttribute("data-jf-theme")).toBe("dark");
    syncHostDesign("");
    expect(document.documentElement.hasAttribute("data-jf-theme")).toBe(false);
  });
});

describe("accordionSection", () => {
  it("opens and closes its body and reports the change", () => {
    const onToggle = vi.fn();
    const { section, body } = accordionSection({ title: "Pricing", summary: "€6.20", onToggle });
    document.body.append(section);
    const toggle = section.querySelector("button")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe(body.id);
    expect(body.hidden).toBe(true);
    expect(section.textContent).toContain("€6.20");
    toggle.click();
    expect(body.hidden).toBe(false);
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("remembers open sections across renders, opening the first by default", () => {
    const memory = createAccordionMemory();
    expect(memory.isOpen("images", 0)).toBe(true);
    expect(memory.isOpen("pricing", 1)).toBe(false);
    memory.toggled("pricing")(true);
    memory.toggled("images")(false);
    expect(memory.isOpen("pricing", 1)).toBe(true);
    expect(memory.isOpen("images", 0)).toBe(false);
  });
});

describe("reportSections inline", () => {
  it("tells the host the frame shows its sections itself", () => {
    const parentPost = vi.fn();
    Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: parentPost } as unknown as Window });
    const bridge = createAdminBridge();
    bridge.reportSections([{ id: "pricing", label: "Pricing" }], { inline: true });
    expect(parentPost).toHaveBeenCalledWith(
      expect.objectContaining({ type: "sections", inline: true, sections: [{ id: "pricing", label: "Pricing" }] }),
      expect.anything(),
    );
    bridge.destroy();
  });
});
