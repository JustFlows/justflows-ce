import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml } from "../../src/index.js";

describe("sanitizeEmailHtml", () => {
  it("keeps the inline styles and table layout an email design needs", () => {
    const html = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#ffeedd" style="padding:24px;background-color:#ffeedd"><h1 style="font-family:Georgia, serif;font-size:28px;color:#7c2d12">Winter sale</h1><a href="https://example.com/shop" style="display:inline-block;padding:12px 20px;background-color:#ea580c;color:#ffffff;border-radius:8px;text-decoration:none">Shop now</a><img src="https://example.com/banner.jpg" alt="Banner" width="560" style="width:100%;max-width:560px;height:auto;border-radius:12px"></td></tr></table>';
    const clean = sanitizeEmailHtml(html);
    expect(clean).toContain('style="padding:24px;background-color:#ffeedd"');
    expect(clean).toContain('bgcolor="#ffeedd"');
    expect(clean).toContain("font-family:Georgia, serif");
    expect(clean).toContain("background-color:#ea580c");
    expect(clean).toContain('<img src="https://example.com/banner.jpg"');
    expect(clean).toContain("<h1");
  });

  it("keeps template tokens in links", () => {
    expect(sanitizeEmailHtml('<a href="{{unsubscribe_url}}">Unsubscribe</a>')).toContain('href="{{unsubscribe_url}}"');
  });

  it("drops scripts, handlers, CSS that loads a URL, positioning, and unsafe links", () => {
    const clean = sanitizeEmailHtml('<div style="background:url(https://t.example/p.gif);position:fixed;color:#111" onclick="x()">Hi</div><script>alert(1)</script><a href="javascript:alert(1)">x</a><form><input></form><iframe src="https://x.example"></iframe>');
    expect(clean).toBe('<div style="color:#111">Hi</div><a rel="noopener noreferrer">x</a>');
  });
});
