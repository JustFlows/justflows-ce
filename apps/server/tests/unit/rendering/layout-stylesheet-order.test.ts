// SPDX-License-Identifier: MIT
import path from "node:path";
import ejs from "ejs";
import { describe, expect, it } from "vitest";

/**
 * CSS provider stylesheets (Tailwind and friends) load before `/theme.css`, so a
 * provider's base reset such as Preflight's `h1..h6 { font-size: inherit }`
 * cannot override the theme's heading sizes, margins and weights.
 */

const layout = path.resolve(process.cwd(), "src/views/layout.ejs");

async function page(): Promise<string> {
  return ejs.renderFile(layout, {
    locale: "en-US",
    dir: "ltr",
    title: "Page",
    body: "<main>Content</main>",
    bodyClass: "",
    justflowsVersion: "test",
    cssProviderStylesheets: [{ href: "/css-providers/abc/dist/tailwind.css" }],
    hreflangLinks: [],
    footerBlocksHtml: "",
    headExtra: "",
    analyticsHead: "",
    pwaBody: "",
    themeCssHref: "/theme.css?v=1",
    t: (key: string) => key,
  }, { strict: false });
}

describe("public page stylesheet order", () => {
  it("links CSS provider stylesheets before the theme stylesheet", async () => {
    const html = await page();
    const provider = html.indexOf('href="/css-providers/abc/dist/tailwind.css"');
    const theme = html.indexOf('href="/theme.css?v=1"');
    expect(provider).toBeGreaterThan(-1);
    expect(theme).toBeGreaterThan(-1);
    expect(provider).toBeLessThan(theme);
  });

  it("keeps the theme stylesheet after the plugin styles slot and before the scripts slot", async () => {
    const html = await page();
    const theme = html.indexOf('href="/theme.css?v=1"');
    expect(html.indexOf("<!--jf:head-styles-->")).toBeLessThan(theme);
    expect(html.indexOf("<!--jf:head-scripts-->")).toBeGreaterThan(theme);
  });
});
