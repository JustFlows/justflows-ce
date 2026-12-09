// SPDX-License-Identifier: MIT
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSitePages } from "../../../src/components/entry/entry-data";

afterEach(() => vi.unstubAllGlobals());

/** A page can be the privacy policy plugins link to, set like the home and blog page (justflows-ce#371). */
describe("useSitePages", () => {
  it("reads and sets the privacy policy page", async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/settings") return new Response(JSON.stringify({ privacy_page_id: "old", timezone: "UTC" }), { status: 200 });
      expect(url).toBe("/api/settings/privacy-page");
      expect(init?.method).toBe("PUT");
      return new Response(JSON.stringify({ ok: true, privacyPageId: JSON.parse(String(init?.body)).contentId }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useSitePages());
    await waitFor(() => expect(result.current.privacyPageId).toBe("old"));
    await act(() => result.current.setSitePage("privacy", "new"));
    expect(result.current.privacyPageId).toBe("new");
    await act(() => result.current.setSitePage("privacy", null));
    expect(result.current.privacyPageId).toBeNull();
  });
});
