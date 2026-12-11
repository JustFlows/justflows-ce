// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_WXR_ITEMS, parseWxr, wxrDate, WxrParseError } from "../../../src/lib/import/wordpress/wxr-parse.js";

const fixture = readFileSync(new URL("../../fixtures/wordpress/sample-export.xml", import.meta.url));

describe("parseWxr", () => {
  const wxr = parseWxr(fixture);

  it("reads the site addresses, authors and declared terms", () => {
    expect(wxr.siteUrl).toBe("https://old.example.com");
    expect(wxr.version).toBe("1.2");
    expect(wxr.authors.map((a) => [a.login, a.email, a.displayName])).toEqual([
      ["editor", "Editor@Example.com", "Eda Editor"],
      ["guest", "guest@elsewhere.test", "Guest Writer"],
    ]);
    expect(wxr.categories).toEqual([
      { id: "2", slug: "news", name: "News &amp; Updates", description: "", parentSlug: "" },
      { id: "3", slug: "releases", name: "Releases", description: "Release notes", parentSlug: "news" },
    ]);
    expect(wxr.tags).toEqual([{ id: "4", slug: "launch", name: "Launch", description: "", parentSlug: "" }]);
  });

  it("reads every item with its fields, terms and meta", () => {
    expect(wxr.items.map((item) => item.postType)).toEqual(["attachment", "post", "page", "post", "post", "revision", ...Array(6).fill("nav_menu_item")]);
    const post = wxr.items[1]!;
    expect(post).toMatchObject({
      title: "Hello &amp; welcome",
      postId: "10",
      slug: "hello-welcome",
      status: "publish",
      creator: "editor",
      date: "2024-01-02T09:30:00.000Z",
      guid: "https://old.example.com/?p=10",
      link: "https://old.example.com/2024/01/hello-welcome/",
    });
    expect(post.content).toContain("<!-- wp:heading -->");
    expect(post.meta).toEqual({ _thumbnail_id: "44" });
    expect(post.terms).toEqual([
      { domain: "category", slug: "releases", name: "Releases" },
      { domain: "post_tag", slug: "launch", name: "Launch" },
      { domain: "post_tag", slug: "undeclared", name: "Undeclared" },
    ]);
    expect(wxr.items[0]!.attachmentUrl).toBe("https://old.example.com/wp-content/uploads/2024/01/sunset.jpg");
    expect(wxr.items[0]!.meta["_wp_attachment_image_alt"]).toBe("Orange sunset");
    expect(wxr.items[2]!.parentId).toBe("19");
    expect(wxr.items[4]!.password).toBe("hunter2");
  });

  it("keeps comment fields out of the item", () => {
    expect(wxr.items[1]!.content).not.toContain("Nice post");
    expect(wxr.items[1]!.postId).toBe("10");
  });

  it("refuses files that are not WordPress exports", () => {
    expect(() => parseWxr("<rss><channel><item><title>x</title></item></channel></rss>")).toThrow(WxrParseError);
    expect(() => parseWxr("<html><body>hello</body></html>")).toThrow(WxrParseError);
  });

  it("refuses exports with too many items", () => {
    const head = '<rss xmlns:wp="http://wordpress.org/export/1.2/"><channel>';
    const items = "<item><wp:post_type>post</wp:post_type></item>".repeat(MAX_WXR_ITEMS + 1);
    expect(() => parseWxr(`${head}${items}</channel></rss>`)).toThrow(/more than/);
  });

  it("does not expand entities declared in the document", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY boom "BOOM">]><rss xmlns:wp="http://wordpress.org/export/1.2/"><channel><item><title>&boom;</title><wp:post_type>post</wp:post_type></item></channel></rss>`;
    expect(parseWxr(xml).items[0]!.title).not.toContain("BOOM");
  });
});

describe("wxrDate", () => {
  it("prefers the GMT date and falls back to pubDate", () => {
    expect(wxrDate("2024-01-02 09:30:00", "")).toBe("2024-01-02T09:30:00.000Z");
    expect(wxrDate("0000-00-00 00:00:00", "Thu, 04 Jan 2024 08:00:00 +0000")).toBe("2024-01-04T08:00:00.000Z");
    expect(wxrDate("", "not a date")).toBe("");
  });
});
