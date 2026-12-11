// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  blockHtml,
  contentToBlocks,
  decodeText,
  expandClassicShortcodes,
  pageSections,
  parseGutenberg,
  type JfBlock,
  type MapContext,
} from "../../../src/lib/import/wordpress/blocks-map.js";

/** Blocks without their random ids, for comparison. */
function shape(blocks: JfBlock[]): unknown[] {
  return blocks.map(({ type, props, children }) => (children ? { type, props, children: shape(children) } : { type, props }));
}

const ctx: MapContext = {
  attachment: (id) =>
    ({
      "44": { url: "/uploads/site/sunset.jpg", alt: "Orange sunset", caption: "" },
      "5": { url: "/uploads/site/beach.jpg", alt: "Beach", caption: "Sand" },
    })[id],
  mediaUrl: (url) => url.replace("https://old.example.com/wp-content/uploads/", "/uploads/site/"),
};

function g(name: string, inner: string, attrs = ""): string {
  return `<!-- wp:${name} ${attrs ? `${attrs} ` : ""}-->${inner}<!-- /wp:${name} -->`;
}

describe("parseGutenberg", () => {
  it("builds the block tree, keeps inner HTML positions and tolerates self-closing blocks", () => {
    const tree = parseGutenberg(`intro${g("group", `<div>${g("paragraph", "<p>a</p>")}</div>`)}<!-- wp:latest-posts {"postsToShow":3} /-->`);
    expect(tree.map((block) => block.name)).toEqual([null, "core/group", "core/latest-posts"]);
    expect(tree[1]!.innerBlocks[0]!.name).toBe("core/paragraph");
    expect(tree[1]!.innerContent).toEqual(["<div>", null, "</div>"]);
    expect(blockHtml(tree[1]!)).toBe("<div><p>a</p></div>");
    expect(tree[2]!.attrs).toEqual({ postsToShow: 3 });
  });

  it("keeps namespaced block names and ignores bad attribute JSON", () => {
    const [block] = parseGutenberg('<!-- wp:acme/slider {"broken": } --><div>x</div><!-- /wp:acme/slider -->');
    expect(block!.name).toBe("acme/slider");
    expect(block!.attrs).toEqual({});
  });
});

describe("contentToBlocks: block editor", () => {
  it("maps core text blocks to native blocks", () => {
    const { blocks, unmapped } = contentToBlocks(
      [
        g("heading", '<h3 class="wp-block-heading">Hi &amp; bye</h3>', '{"level":3}'),
        g("paragraph", '<p>Some <strong>bold</strong> <a href="https://x.test">link</a></p>'),
        g("quote", `<blockquote class="wp-block-quote">${g("paragraph", "<p>Quoted</p>")}<cite>Ann</cite></blockquote>`),
        g("code", '<pre class="wp-block-code"><code class="language-js">let a = 1 &lt; 2;</code></pre>'),
        g("separator", '<hr class="wp-block-separator"/>'),
        g("verse", '<pre class="wp-block-verse">Roses\nViolets</pre>'),
      ].join("\n\n"),
      ctx,
    );
    expect(unmapped.size).toBe(0);
    expect(shape(blocks)).toEqual([
      { type: "core.heading", props: { text: "Hi & bye", level: 3 } },
      { type: "core.paragraph", props: { text: 'Some <strong>bold</strong> <a href="https://x.test" rel="noopener noreferrer">link</a>' } },
      { type: "core.quote", props: { text: "Quoted", attribution: "Ann" } },
      { type: "core.code", props: { code: "let a = 1 < 2;", language: "js" } },
      { type: "core.divider", props: {} },
      { type: "core.paragraph", props: { text: "Roses<br />Violets" } },
    ]);
  });

  it("maps nested lists in the WordPress 6 list format", () => {
    const html = g(
      "list",
      `<ul class="wp-block-list">${g("list-item", `<li>One${g("list", `<ol>${g("list-item", "<li>Inner</li>")}</ol>`, '{"ordered":true}')}</li>`)}</ul>`,
    );
    expect(shape(contentToBlocks(html, ctx).blocks)).toEqual([
      {
        type: "core.list",
        props: { listStyle: "bullet", start: 1, reversed: false, marker: "disc", gap: 8 },
        children: [
          {
            type: "core.list-item",
            props: { text: "One", checked: false },
            children: [
              {
                type: "core.list",
                props: { listStyle: "numbered", start: 1, reversed: false, marker: "decimal", gap: 8 },
                children: [{ type: "core.list-item", props: { text: "Inner", checked: false } }],
              },
            ],
          },
        ],
      },
    ]);
  });

  it("maps images with the attachment's alt text and the new media URL", () => {
    const html = g(
      "image",
      '<figure class="wp-block-image"><a href="#"><img src="https://old.example.com/wp-content/uploads/2024/01/sunset-1024x683.jpg" alt="" class="wp-image-44"/></a><figcaption class="wp-element-caption">The bay</figcaption></figure>',
      '{"id":44}',
    );
    expect(shape(contentToBlocks(html, ctx).blocks)).toEqual([
      { type: "core.image", props: { src: "/uploads/site/2024/01/sunset-1024x683.jpg", alt: "Orange sunset", caption: "The bay", width: 0, height: 0 } },
    ]);
  });

  it("maps layout blocks: columns, groups, buttons, cover, media & text, details", () => {
    const html = [
      g("columns", `<div class="wp-block-columns">${g("column", `<div>${g("paragraph", "<p>L</p>")}</div>`)}${g("column", `<div>${g("paragraph", "<p>R</p>")}</div>`)}</div>`),
      g("group", `<div class="wp-block-group">${g("paragraph", "<p>In group</p>")}</div>`),
      g("buttons", `<div class="wp-block-buttons">${g("button", '<div class="wp-block-button is-style-outline"><a class="wp-block-button__link" href="/contact">Contact</a></div>', '{"className":"is-style-outline"}')}</div>`, '{"layout":{"justifyContent":"center"}}'),
      g("cover", `<div class="wp-block-cover">${g("heading", "<h2>Big</h2>")}</div>`, '{"url":"https://old.example.com/wp-content/uploads/hero.jpg","dimRatio":30,"minHeight":500}'),
      g("media-text", `<div class="wp-block-media-text"><figure><img src="https://old.example.com/wp-content/uploads/side.jpg" alt="Side"/></figure><div>${g("paragraph", "<p>Text</p>")}</div></div>`, '{"mediaPosition":"right"}'),
      g("details", `<details class="wp-block-details"><summary>More</summary>${g("paragraph", "<p>Hidden</p>")}</details>`),
    ].join("\n");
    const blocks = shape(contentToBlocks(html, ctx).blocks) as { type: string; props: Record<string, unknown>; children?: unknown[] }[];
    expect(blocks.map((block) => block.type)).toEqual(["core.columns", "core.group", "core.buttons", "core.cover", "core.media-text", "core.details"]);
    expect(blocks[0]!.props).toEqual({ columns: 2, gap: "md" });
    expect(blocks[0]!.children).toEqual([
      { type: "core.column", props: {}, children: [{ type: "core.paragraph", props: { text: "L" } }] },
      { type: "core.column", props: {}, children: [{ type: "core.paragraph", props: { text: "R" } }] },
    ]);
    expect(blocks[2]).toEqual({
      type: "core.buttons",
      props: { align: "center", direction: "row", gap: 12, wrap: true },
      children: [{ type: "core.button", props: { label: "Contact", url: "/contact", variant: "outline" } }],
    });
    expect(blocks[3]!.props).toMatchObject({ src: "/uploads/site/hero.jpg", overlayOpacity: 30, minHeight: 500 });
    expect(blocks[3]!.children).toEqual([{ type: "core.heading", props: { text: "Big", level: 2 } }]);
    expect(blocks[4]!.props).toMatchObject({ src: "/uploads/site/side.jpg", alt: "Side", mediaSide: "right" });
    expect(blocks[5]!.props).toMatchObject({ summary: "More" });
  });

  it("maps galleries to rows of columns", () => {
    const html = g(
      "gallery",
      `<figure class="wp-block-gallery">${g("image", '<figure><img src="https://old.example.com/wp-content/uploads/a.jpg" alt="A"/></figure>')}${g("image", '<figure><img src="https://old.example.com/wp-content/uploads/b.jpg" alt="B"/></figure>')}</figure>`,
      '{"columns":3}',
    );
    const [row] = shape(contentToBlocks(html, ctx).blocks) as { type: string; props: unknown; children: { children: { props: { src: string } }[] }[] }[];
    expect(row!.type).toBe("core.columns");
    expect(row!.props).toEqual({ columns: 2, gap: "md" });
    expect(row!.children.map((column) => column.children[0]!.props.src)).toEqual(["/uploads/site/a.jpg", "/uploads/site/b.jpg"]);
  });

  it("maps embeds, tables, spacers, video and file blocks", () => {
    const html = [
      g("embed", '<figure class="wp-block-embed"><div>\nhttps://www.youtube.com/watch?v=x\n</div></figure>', '{"url":"https://www.youtube.com/watch?v=x"}'),
      g("table", '<figure class="wp-block-table"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><figcaption>T</figcaption></figure>'),
      '<!-- wp:spacer {"height":"48px"} --><div style="height:48px" aria-hidden="true" class="wp-block-spacer"></div><!-- /wp:spacer -->',
      g("video", '<figure class="wp-block-video"><video controls src="https://old.example.com/wp-content/uploads/clip.mp4"></video></figure>'),
      g("file", '<div class="wp-block-file"><a href="https://old.example.com/wp-content/uploads/menu.pdf">Menu</a></div>', '{"href":"https://old.example.com/wp-content/uploads/menu.pdf"}'),
    ].join("\n");
    expect(shape(contentToBlocks(html, ctx).blocks)).toEqual([
      { type: "core.embed", props: { url: "https://www.youtube.com/watch?v=x", caption: "" } },
      { type: "core.table", props: { caption: "T", rows: [["A", "B"], ["1", "2"]], header: true, footer: false, striped: true, borders: true, fixedLayout: false, align: "left", cellPadding: 12 } },
      { type: "core.spacer", props: { height: 48 } },
      { type: "core.video", props: { src: "/uploads/site/clip.mp4", caption: "" } },
      { type: "core.file", props: { src: "/uploads/site/menu.pdf", label: "Menu", caption: "", download: true } },
    ]);
  });

  it("keeps unknown blocks as sanitised HTML and counts them", () => {
    const html = [
      '<!-- wp:latest-posts /-->',
      g("acme/slider", '<div class="acme-slider">Slide<script>alert(1)</script></div>'),
      g("acme/section", `<div class="acme-section">${g("paragraph", "<p>Native inside</p>")}</div>`),
    ].join("\n");
    const { blocks, unmapped } = contentToBlocks(html, ctx);
    expect(Object.fromEntries(unmapped)).toEqual({ "core/latest-posts": 1, "acme/slider": 1, "acme/section": 1 });
    expect(shape(blocks)).toEqual([
      { type: "core.html", props: { html: '<div class="acme-slider">Slide</div>' } },
      { type: "core.paragraph", props: { text: "Native inside" } },
    ]);
  });
});

describe("contentToBlocks: classic editor", () => {
  it("splits paragraphs on blank lines and keeps single line breaks", () => {
    expect(shape(contentToBlocks("First line\nsecond line\n\nNext paragraph", ctx).blocks)).toEqual([
      { type: "core.paragraph", props: { text: "First line<br />second line" } },
      { type: "core.paragraph", props: { text: "Next paragraph" } },
    ]);
  });

  it("maps [caption], [gallery], bare embed URLs and loose images", () => {
    const html = [
      '[caption id="attachment_5" width="300"]<a href="x"><img class="wp-image-5" src="https://old.example.com/wp-content/uploads/beach-300x200.jpg" alt="" /></a> Sand and sea[/caption]',
      '[gallery ids="44,5" columns="2"]',
      "https://vimeo.com/123",
      '<img src="https://old.example.com/wp-content/uploads/loose.png" alt="Loose" />',
    ].join("\n\n");
    expect(shape(contentToBlocks(html, ctx).blocks)).toEqual([
      { type: "core.image", props: { src: "/uploads/site/beach-300x200.jpg", alt: "Beach", caption: "Sand and sea", width: 0, height: 0 } },
      {
        type: "core.columns",
        props: { columns: 2, gap: "md" },
        children: [
          { type: "core.column", props: {}, children: [{ type: "core.image", props: { src: "/uploads/site/sunset.jpg", alt: "Orange sunset", caption: "", width: 0, height: 0 } }] },
          { type: "core.column", props: {}, children: [{ type: "core.image", props: { src: "/uploads/site/beach.jpg", alt: "Beach", caption: "Sand", width: 0, height: 0 } }] },
        ],
      },
      { type: "core.embed", props: { url: "https://vimeo.com/123", caption: "" } },
      { type: "core.image", props: { src: "/uploads/site/loose.png", alt: "Loose", caption: "", width: 0, height: 0 } },
    ]);
  });

  it("keeps other shortcodes as HTML and reports them", () => {
    const { blocks, unmapped } = contentToBlocks('Intro\n\n[contact-form-7 id="5"]\n\n[Update] still a paragraph', ctx);
    expect(Object.fromEntries(unmapped)).toEqual({ "shortcode:contact-form-7": 1 });
    expect(shape(blocks)).toEqual([
      { type: "core.paragraph", props: { text: "Intro" } },
      { type: "core.html", props: { html: '<p>[contact-form-7 id="5"]</p>' } },
      { type: "core.paragraph", props: { text: "[Update] still a paragraph" } },
    ]);
  });

  it("maps block-level HTML and drops scripts", () => {
    const html = '<h2>Title</h2>\n<ol start="3"><li>c</li></ol>\n<blockquote><p>Q</p></blockquote>\n<hr />\n<script>alert(1)</script>\n<iframe src="https://www.youtube.com/embed/abc123"></iframe>\n<iframe src="https://maps.example/embed"></iframe>';
    const result = contentToBlocks(html, ctx);
    const blocks = shape(result.blocks) as { type: string; props: Record<string, unknown> }[];
    expect(blocks.map((block) => block.type)).toEqual(["core.heading", "core.list", "core.quote", "core.divider", "core.embed"]);
    expect(blocks[1]!.props).toMatchObject({ listStyle: "numbered", start: 3 });
    expect(blocks[4]!.props).toEqual({ url: "https://www.youtube.com/watch?v=abc123", caption: "" });
    expect(Object.fromEntries(result.unmapped)).toEqual({ iframe: 1 });
  });

  it("only treats lowercase names on their own line as shortcodes", () => {
    expect(expandClassicShortcodes("[Note] hello")).toBe("[Note] hello");
    expect(expandClassicShortcodes("text [inline] text")).toBe("text [inline] text");
    expect(expandClassicShortcodes("[box]\ninside\n[/box]")).toContain('<jf-shortcode data-name="box">');
  });
});

describe("decodeText", () => {
  it("decodes HTML entities and drops markup", () => {
    expect(decodeText("News &amp; Updates")).toBe("News & Updates");
    expect(decodeText("A <em>short</em> &#8220;intro&#8221;")).toBe("A short “intro”");
  });
});

describe("site blocks", () => {
  const footer = [
    "<!-- wp:site-logo /-->",
    '<!-- wp:site-title {"level":2} /-->',
    "<!-- wp:site-tagline /-->",
    '<!-- wp:navigation {"ariaLabel":"Footer 1","layout":{"type":"flex","orientation":"vertical"},"justflowsMenu":"footer-1"} /-->',
    '<!-- wp:navigation {"justflowsMenu":"footer-2"} /-->',
  ].join("\n");

  it("maps site logo, title and tagline, and navigation to the imported menu", () => {
    const { blocks, unmapped } = contentToBlocks(footer, { ...ctx, menuSlug: (key) => (key === "footer-1" ? "footer-links" : null) });
    expect(shape(blocks)).toEqual([
      { type: "core.site-logo", props: {} },
      { type: "core.site-title", props: { level: 2 } },
      { type: "core.site-tagline", props: {} },
      { type: "core.navigation", props: { menuSlug: "footer-links", label: "Footer 1", menuLayout: "vertical" } },
    ]);
    expect(unmapped.size).toBe(0);
  });

  it("treats navigation as an unknown block when the import has no menus for it", () => {
    const { blocks, unmapped } = contentToBlocks('<!-- wp:navigation {"ref":7} /-->', ctx);
    /** A self-closing block has no markup to keep as HTML. */
    expect(blocks).toEqual([]);
    expect(unmapped.get("core/navigation")).toBe(1);
  });
});

describe("pageSections", () => {
  const block = (type: string): JfBlock => ({ id: type, type, version: 1, props: {} });
  const section = (width: string, children: unknown[]) => ({
    type: "core.section",
    props: { background: "default", padding: "md", align: "left" },
    children: [{ type: "core.container", props: { width }, children }],
  });

  it("puts runs of blocks in a section with a container and keeps full-width blocks as they are", () => {
    const cover = { ...block("core.cover"), children: [block("core.heading")] };
    const out = pageSections([block("core.heading"), block("core.paragraph"), cover, block("core.list")]);
    expect(shape(out)).toEqual([
      section("default", [{ type: "core.heading", props: {} }, { type: "core.paragraph", props: {} }]),
      { type: "core.cover", props: {}, children: [{ type: "core.heading", props: {} }] },
      section("default", [{ type: "core.list", props: {} }]),
    ]);
  });

  it("gives wide block types a wide container of their own", () => {
    const out = pageSections([block("core.paragraph"), block("x.list"), block("core.paragraph")], new Set(["x.list"]));
    expect(shape(out)).toEqual([
      section("default", [{ type: "core.paragraph", props: {} }]),
      section("wide", [{ type: "x.list", props: {} }]),
      section("default", [{ type: "core.paragraph", props: {} }]),
    ]);
  });

  it("leaves sections alone and returns nothing for an empty page", () => {
    const existing = { ...block("core.section"), children: [block("core.paragraph")] };
    expect(pageSections([existing])).toEqual([existing]);
    expect(pageSections([])).toEqual([]);
  });
});
