// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { fontStep, spaceStep, wpBlockStyle } from "../../../src/lib/import/wordpress/block-style-map.js";
import { contentToBlocks, type MapContext } from "../../../src/lib/import/wordpress/blocks-map.js";

const presetColor = (slug: string) => ({ primary: "#ff6600" })[slug as "primary"];

describe("spaceStep", () => {
  it("maps WordPress spacing presets and plain lengths to the nearest space step", () => {
    expect(spaceStep("var:preset|spacing|50")).toBe("6");
    expect(spaceStep("24px")).toBe("4");
    expect(spaceStep("2rem")).toBe("5");
    expect(spaceStep("0")).toBe("0");
  });

  it("leaves out values it cannot place on the scale", () => {
    expect(spaceStep("clamp(1rem, 2vw, 3rem)")).toBe("");
    expect(spaceStep(undefined)).toBe("");
  });
});

describe("fontStep", () => {
  it("maps font size presets and lengths to the nearest type step", () => {
    expect(fontStep("large")).toBe("xl");
    expect(fontStep("28px")).toBe("3xl");
    expect(fontStep("1.125rem")).toBe("lg");
  });
});

describe("wpBlockStyle", () => {
  it("reads spacing, width, height, radius and colours from a group", () => {
    const result = wpBlockStyle(
      "core/group",
      {
        align: "full",
        backgroundColor: "primary",
        textColor: "unknown",
        style: {
          spacing: { padding: { top: "var:preset|spacing|60", bottom: "48px", left: "20px" }, margin: { top: "0" } },
          border: { radius: "12px" },
          dimensions: { minHeight: "80vh" },
        },
      },
      presetColor,
    );
    expect(result.style).toEqual({
      padTop: "7",
      padBottom: "6",
      padX: "4",
      marginTop: "0",
      width: "full",
      minHeight: 80,
      radius: "md",
      background: "#ff6600",
    });
    /** `unknown` is a theme colour the export does not define. */
    expect(result.unresolvedColors).toBe(1);
  });

  it("reads a cover's height in vh only", () => {
    expect(wpBlockStyle("core/cover", { minHeight: 60, minHeightUnit: "vh" }).style).toEqual({ minHeight: 60 });
    expect(wpBlockStyle("core/cover", { minHeight: 400, minHeightUnit: "px" }).style).toBeUndefined();
  });

  it("reads text alignment, font size and custom colours from text blocks", () => {
    const result = wpBlockStyle(
      "core/paragraph",
      { align: "center", fontSize: "small", style: { color: { background: "#123456", text: "var:preset|color|primary" } } },
      presetColor,
    );
    expect(result.style).toEqual({ textAlign: "center", fontSize: "sm", background: "#123456", textColor: "#ff6600" });
  });

  it("gives wide and full width only to container blocks", () => {
    expect(wpBlockStyle("core/paragraph", { align: "full" }).style).toBeUndefined();
  });

  it("turns a round border into the pill radius", () => {
    expect(wpBlockStyle("core/button", { style: { border: { radius: "50%" } } }).style).toEqual({ radius: "pill" });
  });

  it("drops colour values that are not colours", () => {
    expect(wpBlockStyle("core/heading", { style: { color: { background: "url(x)" } } }).style).toBeUndefined();
  });
});

describe("contentToBlocks styling", () => {
  it("puts the style on each mapped block and counts unknown theme colours", () => {
    const ctx: MapContext = { attachment: () => undefined, mediaUrl: (url) => url, presetColor };
    const result = contentToBlocks(
      '<!-- wp:group {"backgroundColor":"primary","textColor":"nope","style":{"spacing":{"padding":{"top":"32px"}}}} -->' +
        '<div class="wp-block-group"><!-- wp:paragraph {"align":"center"} --><p class="has-text-align-center">Hi</p><!-- /wp:paragraph --></div>' +
        "<!-- /wp:group -->",
      ctx,
    );
    expect(result.blocks[0]).toMatchObject({ type: "core.group", props: { style: { padTop: "5", background: "#ff6600" } } });
    expect(result.blocks[0]!.children![0]).toMatchObject({ type: "core.paragraph", props: { text: "Hi", style: { textAlign: "center" } } });
    expect(result.themeColors).toBe(1);
  });

  it("counts no theme colours for classic content", () => {
    expect(contentToBlocks("<p>Plain</p>").themeColors).toBe(0);
  });
});
