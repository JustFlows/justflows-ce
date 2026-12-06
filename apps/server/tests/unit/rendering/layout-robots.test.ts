// SPDX-License-Identifier: MIT
import path from "node:path";
import ejs from "ejs";
import { describe, expect, it } from "vitest";

/** A page set to "Don't index" asks search engines not to index it; a hidden site blocks more. */

const layout = path.resolve(process.cwd(), "src/views/layout.ejs");

async function page(extra: Record<string, unknown>): Promise<string> {
  return ejs.renderFile(layout, {
    locale: "en",
    title: "Page",
    body: "<main>Content</main>",
    bodyClass: "",
    justflowsVersion: "test",
    cssProviderStylesheets: [],
    hreflangLinks: [],
    footerBlocksHtml: "",
    headExtra: "",
    analyticsHead: "",
    pwaBody: "",
    themeCssHref: "/theme.css",
    t: (key: string) => key,
    ...extra,
  }, { strict: false });
}

describe("robots meta tag", () => {
  it("prints noindex, follow for a noindex page", async () => {
    const html = await page({ noindex: true });
    expect(html).toContain('<meta name="robots" content="noindex, follow">');
  });

  it("prints nothing for an indexed page", async () => {
    expect(await page({ noindex: false })).not.toContain('name="robots"');
  });

  it("prints only the site-wide noindex, nofollow when the site discourages search engines", async () => {
    const html = await page({ noindex: true, discourageSearchEngines: true });
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toContain("noindex, follow");
  });
});
