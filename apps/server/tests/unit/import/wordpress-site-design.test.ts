// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSiteExport } from "../../../src/lib/import/wordpress/site-export.js";
import {
  colorResolver,
  designFromSite,
  fontFaceCss,
  fontSizeResolver,
  menuLocations,
  mix,
  withImportedFontCss,
} from "../../../src/lib/import/wordpress/site-design.js";

const blockTheme = parseSiteExport(readFileSync(new URL("../../fixtures/wordpress/site-export/block-theme.site.json", import.meta.url)));
const classicTheme = parseSiteExport(readFileSync(new URL("../../fixtures/wordpress/site-export/classic-theme.site.json", import.meta.url)));

describe("designFromSite: block theme", () => {
  const design = designFromSite(blockTheme);

  it("takes background and text from global styles, and the custom palette colour as primary when the button matches the text", () => {
    expect(design.mods.colors).toMatchObject({ "--color-bg": "#fdf6ec", "--color-text": "#111111", "--color-primary": "#d9480f" });
    expect(design.mods.colors["--color-primary-hover"]).toMatch(/^#[0-9a-f]{6}$/);
    expect(design.mods.colors["--color-surface"]).toBe(mix("#fdf6ec", "#111111", 0.04));
    expect(design.mods.colors["--color-muted"]).toBe(mix("#111111", "#fdf6ec", 0.4));
    expect(design.mods.colors["--color-border"]).toBe(mix("#fdf6ec", "#111111", 0.15));
  });

  it("sets the body and heading font and lists the font file to install", () => {
    expect(design.mods.typography["--font-sans"]).toBe("Manrope, sans-serif");
    expect(design.mods.headings["--font-heading"]).toBe("Manrope, sans-serif");
    expect(design.fonts).toEqual(["Manrope"]);
    expect(design.fontFaces).toEqual([
      { family: "Manrope", weight: "200 800", style: "normal", display: "swap", path: "fonts/Manrope-VariableFont_wght.woff2" },
    ]);
  });

  it("brings sizes into the customizer's ranges and steps", () => {
    /** TT5's body size is fluid up to 22 px; the customizer stops at 20. */
    expect(design.mods.typography["baseFontSize"]).toBe(20);
    expect(design.mods.headings).toMatchObject({ "--heading-weight": "400", "--heading-line": 1.15, "--h1-size": 3, "--h2-size": 2, "--h3-size": 1.4 });
    expect(Object.is(design.mods.headings["--heading-tracking"], 0)).toBe(true);
    expect(design.mods.spacing["--block-gap"]).toBe(1.25);
    expect(design.mods.layout).toEqual({ contentWidth: 645, "--max-width-wide": 1340 });
  });

  it("reads the header and footer and the menus they show", () => {
    expect(design.classic).toBe(false);
    expect(design.header).toEqual({ showLogo: false, showTitle: true, menuKey: "nav-7", background: "" });
    expect(design.footer).toContain("wp:site-tagline");
    expect(design.menus).toEqual({ header: "nav-7", footer: "footer-1" });
  });
});

describe("designFromSite: classic theme", () => {
  const design = designFromSite(classicTheme);

  it("takes colours from theme mods, not WordPress's default button, and has no header or footer to read", () => {
    expect(design.classic).toBe(true);
    expect(design.mods.colors).toMatchObject({ "--color-bg": "#f4efe6" });
    /** The fixture's global button is core's #32373c default: a classic theme's buttons are styled in its own CSS. */
    expect(design.mods.colors["--color-primary"]).toBeUndefined();
    expect(design.mods.colors["--color-primary-hover"]).toBeUndefined();
    expect(design.header).toBeNull();
    expect(design.footer).toBeNull();
    expect(design.menus.header).toBe("menu-4");
  });

  it("reads colour and font theme mods by name", () => {
    const site = { ...classicTheme, classic: { themeMods: { background_color: "fff", accent_color: "#0a7d5a", body_font_family: "Georgia, serif" }, customCss: "" } };
    const custom = designFromSite(site);
    expect(custom.mods.colors).toMatchObject({ "--color-bg": "#fff", "--color-primary": "#0a7d5a" });
    expect(custom.mods.typography["--font-sans"]).toBe("Georgia, serif");
  });
});

describe("value resolution", () => {
  it("resolves palette references and refuses computed or keyword colours", () => {
    const color = colorResolver(blockTheme);
    expect(color("var(--wp--preset--color--contrast)")).toBe("#111111");
    expect(color("var:preset|color|brand")).toBe("#d9480f");
    expect(color("currentColor")).toBeNull();
    expect(color("color-mix(in srgb, currentColor 20%, transparent)")).toBeNull();
    expect(color("var(--wp--preset--color--accent-6)")).toBeNull();
    expect(color("red; } body { display:none")).toBeNull();
  });

  it("uses a fluid size's largest value and plain px or rem lengths", () => {
    const size = fontSizeResolver(blockTheme);
    expect(size("var(--wp--preset--font-size--x-large)")).toBe(32);
    expect(size("var(--wp--preset--font-size--small)")).toBe(14);
    expect(size("18px")).toBe(18);
    expect(size("clamp(1rem, 2vw, 1.5rem)")).toBe(24);
    expect(size("2vw")).toBeNull();
  });

  it("finds the header and footer menus by location slug or label", () => {
    const menu = (key: string, slug: string, label = slug) => ({ key, name: key, slug: key, source: "menu", locations: [{ slug, label }], items: [] });
    expect(menuLocations([menu("a", "footer"), menu("b", "primary")])).toEqual({ header: "b", footer: "a" });
    expect(menuLocations([menu("a", "menu-2", "Bottom links")])).toEqual({ header: null, footer: "a" });
  });
});

describe("imported font CSS", () => {
  it("writes @font-face rules and leaves out values that could break out of them", () => {
    const css = fontFaceCss([
      { family: "Manrope", weight: "200 800", style: "normal", display: "swap", url: "/uploads/site-1/a.woff2" },
      { family: 'Evil"; } body {', weight: "400", style: "normal", display: "swap", url: "/uploads/site-1/b.woff2" },
      { family: "Mono", weight: "400; color:red", style: "italic", display: "nope", url: "/uploads/site-1/c.woff" },
      { family: "Remote", weight: "400", style: "normal", display: "swap", url: "https://evil.example/font.woff2" },
    ]);
    expect(css).toContain('font-family: "Manrope";\n  src: url("/uploads/site-1/a.woff2") format("woff2");\n  font-weight: 200 800;');
    expect(css).toContain('src: url("/uploads/site-1/c.woff") format("woff");\n  font-weight: 400;\n  font-style: italic;\n  font-display: swap;');
    expect(css).not.toContain("Evil");
    expect(css).not.toContain("evil.example");
    expect(fontFaceCss([])).toBe("");
  });

  it("replaces the block an earlier import wrote and keeps the rest of Additional CSS", () => {
    const first = fontFaceCss([{ family: "A", weight: "400", style: "normal", display: "swap", url: "/uploads/a.woff2" }]);
    const second = fontFaceCss([{ family: "B", weight: "400", style: "normal", display: "swap", url: "/uploads/b.woff2" }]);
    const css = withImportedFontCss(".hero { color: red; }", first);
    expect(css).toBe(`${first}\n\n.hero { color: red; }`);
    const again = withImportedFontCss(css, second);
    expect(again).toBe(`${second}\n\n.hero { color: red; }`);
    expect(withImportedFontCss(again, "")).toBe(".hero { color: red; }");
  });
});
