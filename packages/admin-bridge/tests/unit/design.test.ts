// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from "vitest";
import { accordionSection, applyAdminStyles, applySurface, createAccordionMemory, createAdminBridge, homeCard, homeCardMessage, inSidebar, syncHostDesign } from "../../src/index.js";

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

  /**
   * "System" with a dark OS: the context theme is empty, but the admin resolves
   * to `color-scheme: dark`. The frame must match it, or the browser paints an
   * opaque white canvas behind the plugin's transparent body.
   */
  it("copies the admin's resolved colour scheme when following the system", () => {
    const original = Object.getOwnPropertyDescriptor(window, "parent");
    const parentDoc = document.implementation.createHTMLDocument("admin");
    Object.defineProperty(window, "parent", { configurable: true, value: { document: parentDoc } as unknown as Window });
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      colorScheme: "dark",
      getPropertyValue: () => "",
      fontFamily: "",
      fontSize: "",
      lineHeight: "",
      color: "",
    } as unknown as CSSStyleDeclaration);
    try {
      syncHostDesign("");
      expect(document.documentElement.hasAttribute("data-jf-theme")).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe("dark");
    } finally {
      document.documentElement.style.removeProperty("color-scheme");
      if (original) Object.defineProperty(window, "parent", original);
    }
  });

  it("goes dark with the system when opened outside the admin", () => {
    applyAdminStyles();
    const css = document.getElementById("jf-admin-bridge-primitives")!.textContent ?? "";
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*:where\(:root:not\(\[data-jf-theme="light"\]\)\) \{[^}]*color-scheme: dark;/);
    expect(css).toMatch(/:where\(:root\[data-jf-theme="dark"\]\) \{[^}]*color-scheme: dark;/);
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

describe("homeCard", () => {
  it("marks the Home card surface", () => {
    applySurface("card");
    expect(document.documentElement.getAttribute("data-jf-surface")).toBe("card");
    /** The host draws the card, so the app's page padding goes. */
    expect(document.getElementById("jf-admin-bridge-styles")!.textContent).toContain('html[data-jf-surface="card"] .jf-stack { padding: 0; }');
    expect(inSidebar()).toBe(false);
  });

  it("shows a number, a note and a line chart as one button that opens the plugin", () => {
    const onOpen = vi.fn();
    const card = homeCard({ value: "412", note: "+18% vs last Tuesday", tone: "up", series: [3, 5, 4, 8], label: "Open Analytics", onOpen });
    document.body.append(card);
    expect(card.tagName).toBe("BUTTON");
    expect(card.textContent).toBe("412+18% vs last TuesdayOpen Analytics");
    expect(card.querySelector(".jf-homecard__note--up")).not.toBeNull();
    expect(card.querySelector(".jf-homecard__line")!.getAttribute("d")).toMatch(/^M0\.0 /);
    card.click();
    expect(onOpen).toHaveBeenCalledOnce();
    expect(document.querySelectorAll("#jf-admin-bridge-styles")).toHaveLength(1);
  });

  it("draws bars, and no chart for fewer than two values", () => {
    const bars = homeCard({ value: "23", series: [1, 0, 4], chart: "bars", label: "Open Bookings", onOpen: () => {} });
    expect(bars.querySelectorAll(".jf-homecard__bar")).toHaveLength(3);
    expect(homeCard({ value: "0", series: [5], label: "x", onOpen: () => {} }).querySelector("svg")).toBeNull();
  });

  it("offers a quiet message in place of a number", () => {
    expect(homeCardMessage("No orders yet.").textContent).toBe("No orders yet.");
  });
});
