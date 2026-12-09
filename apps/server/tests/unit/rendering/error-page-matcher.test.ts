import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ setting: vi.fn(), query: vi.fn() }));
vi.mock("../../../src/lib/settings/site-settings.js", () => ({ getSiteSetting: mocks.setting, setSiteSetting: vi.fn() }));
vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => ({ query: mocks.query }) }));
import { errorPageMatcher } from "../../../src/lib/rendering/error-pages.js";

const PAGE_404 = "2c1d0e8a-4b3f-41a2-9c7d-0e1f2a3b4c5d";

describe("errorPageMatcher", () => {
  beforeEach(() => vi.clearAllMocks());

  /** Error pages are system pages: the sitemap, llms.txt and search engines must skip them in every language. */
  it("matches the chosen error page and its translations, nothing else", async () => {
    mocks.setting.mockResolvedValue({ "404": { source: "page", pageId: PAGE_404 }, "403": { source: "builtin" } });
    mocks.query.mockResolvedValue([{ id: PAGE_404, translation_group_id: "group-404" }]);
    const isErrorPage = await errorPageMatcher("site-a");
    expect(isErrorPage({ id: PAGE_404 })).toBe(true);
    expect(isErrorPage({ id: "nl-404", translationGroupId: "group-404" })).toBe(true);
    expect(isErrorPage({ id: "about", translationGroupId: "group-about" })).toBe(false);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("site_id = ?"), ["site-a", PAGE_404]);
  });

  it("reads no content when no error page is a page", async () => {
    mocks.setting.mockResolvedValue({ "404": { source: "theme" } });
    const isErrorPage = await errorPageMatcher("site-a");
    expect(isErrorPage({ id: PAGE_404 })).toBe(false);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
