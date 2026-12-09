// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const stored = new Map<string, unknown>();
const allows = vi.fn(() => true);

vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => ({ query }) }));
vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (_site: string, key: string) => stored.get(key),
  setSiteSetting: async (_site: string, key: string, value: unknown) => void stored.set(key, value),
  deleteSiteSetting: async (_site: string, key: string) => void stored.delete(key),
}));
vi.mock("../../../src/lib/cache/cache-revalidate.js", () => ({ revalidateOnUpdate: vi.fn() }));
vi.mock("../../../src/lib/content/visibility-scope.js", () => ({ getAnonymousVisibilityScope: async () => ({ allows }) }));
vi.mock("../../../src/lib/navigation/permalinks-db.js", () => ({
  contentPermalink: async (item: { slug: string; locale: string }) => (item.locale === "nl" ? `/${item.slug}` : `/${item.locale}/${item.slug}`),
}));

import { resolvePrivacyPolicy, setPrivacyPageId } from "../../../src/lib/content/privacy-page.js";

const ID = "2c1d0e8a-4b3f-41a2-9c7d-0e1f2a3b4c5d";
const original = { id: ID, site_id: "s", type: "page", title: "Privacyverklaring", slug: "privacy", locale: "nl", translation_group_id: ID, status: "published" };
const english = { ...original, id: "e", title: "Privacy policy", slug: "privacy-policy", locale: "en" };

beforeEach(() => {
  query.mockReset();
  stored.clear();
  allows.mockReturnValue(true);
});

describe("privacy policy page", () => {
  it("links nothing until a page is marked", async () => {
    expect(await resolvePrivacyPolicy("s", "nl", "https://kandzo.test")).toBeNull();
  });

  it("only accepts an existing page", async () => {
    query.mockResolvedValueOnce([]);
    await expect(setPrivacyPageId("s", ID)).rejects.toThrow("Page not found");
    query.mockResolvedValueOnce([{ id: ID, type: "post" }]);
    await expect(setPrivacyPageId("s", ID)).rejects.toThrow("must be a page");
    query.mockResolvedValueOnce([{ id: ID, type: "page" }]);
    expect(await setPrivacyPageId("s", ID)).toBe(ID);
    expect(await setPrivacyPageId("s", null)).toBeNull();
  });

  it("links the translation in the visitor's language, else the original", async () => {
    stored.set("privacy_page_id", ID);
    query.mockResolvedValueOnce([original]).mockResolvedValueOnce([english]);
    expect(await resolvePrivacyPolicy("s", "en", "https://kandzo.test/")).toEqual({
      url: "https://kandzo.test/en/privacy-policy", path: "/en/privacy-policy", title: "Privacy policy", locale: "en",
    });
    query.mockResolvedValueOnce([original]).mockResolvedValueOnce([]);
    expect(await resolvePrivacyPolicy("s", "de", "")).toMatchObject({ url: "/privacy", locale: "nl" });
  });

  it("links nothing when the page is unpublished, deleted, or not public", async () => {
    stored.set("privacy_page_id", ID);
    query.mockResolvedValueOnce([{ ...original, status: "draft" }]);
    expect(await resolvePrivacyPolicy("s", "nl", "")).toBeNull();
    query.mockResolvedValueOnce([]);
    expect(await resolvePrivacyPolicy("s", "nl", "")).toBeNull();
    allows.mockReturnValue(false);
    query.mockResolvedValueOnce([original]);
    expect(await resolvePrivacyPolicy("s", "nl", "")).toBeNull();
  });
});
