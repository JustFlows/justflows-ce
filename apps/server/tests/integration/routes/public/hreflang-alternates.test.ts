import { describe, expect, it } from "vitest";
import { hreflangAlternates, sanitizeHtmlAlternates } from "../../../../src/routes/public/public-site.js";

const ACTIVE = ["nl-NL", "en-US"];
const DEFAULT = "nl-NL";

describe("hreflangAlternates", () => {
  it("returns nothing for a single-language site", () => {
    expect(
      hreflangAlternates({
        activeLocales: ["nl-NL"],
        defaultLocale: DEFAULT,
        currentPath: "/over-ons",
        translations: [{ locale: "nl-NL", slug: "over-ons" }],
      }),
    ).toEqual([]);
  });

  it("lists every active locale plus x-default for the home page", () => {
    expect(
      hreflangAlternates({
        activeLocales: ACTIVE,
        defaultLocale: DEFAULT,
        currentPath: "/",
        translations: [],
      }),
    ).toEqual([
      { locale: "nl-NL", href: "/" },
      { locale: "en-US", href: "/en-US" },
      { locale: "x-default", href: "/" },
    ]);
  });

  // The English URL is served (as a fallback to the default language) even
  // though only the Dutch row exists, so it must still be referenced — with the
  // locale prefix — and the page must reference itself.
  it("reuses the current path for a locale with no translated row", () => {
    expect(
      hreflangAlternates({
        activeLocales: ACTIVE,
        defaultLocale: DEFAULT,
        currentPath: "/over-ons",
        translations: [{ locale: "nl-NL", slug: "over-ons" }],
      }),
    ).toEqual([
      { locale: "nl-NL", href: "/over-ons" },
      { locale: "en-US", href: "/en-US/over-ons" },
      { locale: "x-default", href: "/over-ons" },
    ]);
  });

  it("uses each locale's own slug when a real translation exists", () => {
    expect(
      hreflangAlternates({
        activeLocales: ACTIVE,
        defaultLocale: DEFAULT,
        currentPath: "/about-us",
        translations: [
          { locale: "nl-NL", slug: "over-ons" },
          { locale: "en-US", slug: "about-us" },
        ],
      }),
    ).toEqual([
      { locale: "nl-NL", href: "/over-ons" },
      { locale: "en-US", href: "/en-US/about-us" },
      { locale: "x-default", href: "/over-ons" },
    ]);
  });

  /** A post under a type base (`typeBases.post = "blog"`): the permalink, not the bare slug. */
  it("uses each translation's permalink, type base included, as an absolute URL", () => {
    expect(
      hreflangAlternates({
        activeLocales: ["nl", "en"],
        defaultLocale: "nl",
        currentPath: "/blog/test-artikel",
        translations: [
          { locale: "nl", slug: "test-artikel", href: "/blog/test-artikel" },
          { locale: "en", slug: "test-article", href: "/en/blog/test-article" },
        ],
        origin: "https://example.com/",
      }),
    ).toEqual([
      { locale: "nl", href: "https://example.com/blog/test-artikel" },
      { locale: "en", href: "https://example.com/en/blog/test-article" },
      { locale: "x-default", href: "https://example.com/blog/test-artikel" },
    ]);
  });

  it("makes the fallback links absolute too", () => {
    expect(
      hreflangAlternates({
        activeLocales: ACTIVE,
        defaultLocale: DEFAULT,
        currentPath: "/over-ons",
        translations: [{ locale: "nl-NL", slug: "over-ons" }],
        origin: "https://example.com",
      }),
    ).toEqual([
      { locale: "nl-NL", href: "https://example.com/over-ons" },
      { locale: "en-US", href: "https://example.com/en-US/over-ons" },
      { locale: "x-default", href: "https://example.com/over-ons" },
    ]);
  });

  it("ignores a permalink that is not a site path", () => {
    expect(
      hreflangAlternates({
        activeLocales: ACTIVE,
        defaultLocale: DEFAULT,
        currentPath: "/over-ons",
        translations: [
          { locale: "nl-NL", slug: "over-ons", href: "//evil.example/x" },
          { locale: "en-US", slug: "about-us", href: "https://evil.example/x" },
        ],
      }),
    ).toEqual([
      { locale: "nl-NL", href: "/over-ons" },
      { locale: "en-US", href: "/en-US/about-us" },
      { locale: "x-default", href: "/over-ons" },
    ]);
  });
});

describe("sanitizeHtmlAlternates", () => {
  const ORIGIN = "https://example.com";

  it("keeps valid entries and makes site paths absolute", () => {
    expect(
      sanitizeHtmlAlternates(
        [
          { locale: "nl", href: "https://example.com/blog/a" },
          { locale: "en-US", href: "/en-US/blog/b" },
          { locale: "x-default", href: "https://example.com/blog/a" },
        ],
        ORIGIN,
      ),
    ).toEqual([
      { locale: "nl", href: "https://example.com/blog/a" },
      { locale: "en-US", href: "https://example.com/en-US/blog/b" },
      { locale: "x-default", href: "https://example.com/blog/a" },
    ]);
  });

  it("drops invalid entries and keeps only the first per language", () => {
    expect(
      sanitizeHtmlAlternates(
        [
          { locale: "nl", href: "https://example.com/a" },
          { locale: "NL", href: "https://example.com/duplicate" },
          { locale: "en\" onload=\"x", href: "https://example.com/b" },
          { locale: "de", href: "javascript:alert(1)" },
          { locale: "fr", href: "//evil.example/c" },
          { locale: "es", href: 42 },
          null,
          "en",
        ],
        ORIGIN,
      ),
    ).toEqual([{ locale: "nl", href: "https://example.com/a" }]);
  });

  it("returns nothing for a non-array", () => {
    expect(sanitizeHtmlAlternates(undefined, ORIGIN)).toEqual([]);
    expect(sanitizeHtmlAlternates("nope", ORIGIN)).toEqual([]);
  });
});
