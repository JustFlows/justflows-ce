// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSiteExport, SiteExportError } from "../../../src/lib/import/wordpress/site-export.js";

const blockTheme = readFileSync(new URL("../../fixtures/wordpress/site-export/block-theme.site.json", import.meta.url));
const classicTheme = readFileSync(new URL("../../fixtures/wordpress/site-export/classic-theme.site.json", import.meta.url));

describe("parseSiteExport", () => {
  it("reads the plugin's site.json for a block theme", () => {
    const site = parseSiteExport(blockTheme);
    expect(site.site).toMatchObject({ title: "Acme Studio", tagline: "Design that ships", logo: "site/logo.webp", favicon: "site/favicon.webp" });
    expect(site.theme).toMatchObject({ name: "Twenty Twenty-Five", blockTheme: true });
    expect(site.reading).toMatchObject({ showOnFront: "page", frontPage: "4", postsPage: "5" });
    expect(site.styles.palette?.find((entry) => entry.slug === "brand")).toMatchObject({ color: "#d9480f", origin: "custom" });
    expect(site.styles.fontFamilies?.[0]).toMatchObject({ slug: "manrope", fontFace: [{ src: ["fonts/Manrope-VariableFont_wght.woff2"] }] });
    expect(site.templates?.header).toContain('"justflowsMenu":"nav-7"');
    const nav = site.menus.find((menu) => menu.key === "nav-7")!;
    expect(nav).toMatchObject({ name: "Main navigation", source: "navigation", locations: [{ slug: "header" }] });
    expect(nav.items[1]).toMatchObject({ title: "Journal", type: "post_type", objectId: "5", children: [{ title: "Stories", type: "taxonomy", object: "category" }] });
    expect(site.files.themeAssets?.[0]?.path).toMatch(/^theme-assets\/twentytwentyfive\//);
  });

  it("reads a classic theme's mods and menu locations", () => {
    const site = parseSiteExport(classicTheme);
    expect(site.theme.blockTheme).toBe(false);
    expect(site.templates).toBeNull();
    expect(site.classic?.themeMods).toMatchObject({ background_color: "f4efe6" });
    expect(site.menus[0]).toMatchObject({ key: "menu-4", locations: [{ slug: "primary", label: "Primary menu" }] });
  });

  it("refuses another format, an unknown version and broken JSON", () => {
    expect(() => parseSiteExport("{")).toThrow(SiteExportError);
    expect(() => parseSiteExport(JSON.stringify({ format: "something-else", version: 1 }))).toThrow(/not from the Justflows Export plugin/);
    expect(() => parseSiteExport(JSON.stringify({ format: "justflows-wordpress-export", version: 2 }))).toThrow(/version 2 is not supported/);
  });

  it("keeps going past odd fields: they become empty instead of failing the import", () => {
    const site = parseSiteExport(
      JSON.stringify({
        format: "justflows-wordpress-export",
        version: 1,
        site: { title: 42, logo: "site/logo.png" },
        reading: { frontPage: "../4", postsPage: 5 },
        styles: { palette: [{ slug: "a", color: "#fff", name: "A", origin: "theme" }, "nonsense"], global: "nope" },
        menus: [{ key: "bad key!", name: "x" }, { key: "menu-1", name: "Main", items: [{ title: "Home", children: "no" }] }],
      }),
    );
    expect(site.site).toMatchObject({ title: "", logo: "site/logo.png" });
    expect(site.reading).toMatchObject({ frontPage: null, postsPage: "5" });
    expect(site.styles.palette).toHaveLength(1);
    expect(site.styles.global).toEqual({});
    expect(site.menus).toHaveLength(1);
    expect(site.menus[0]!.items).toEqual([{ title: "Home", type: "", object: "", objectId: "", url: "", target: "", children: [] }]);
  });

  it("refuses a site.json over 5 MB", () => {
    expect(() => parseSiteExport(" ".repeat(5 * 1024 * 1024 + 1))).toThrow(/larger than 5 MB/);
  });
});
