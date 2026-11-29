// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ siteId: "site-a", providers: new Map<string, string>() }));

vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteId: async () => state.siteId,
}));
vi.mock("../../../src/lib/comments/comments-settings.js", () => ({
  getCommentSettings: async (siteId: string) => ({ captchaProvider: state.providers.get(siteId) ?? "none" }),
}));

import { getCaptchaProviderForCsp } from "../../../src/lib/comments/comments-captcha-csp.js";

describe("CAPTCHA provider for the CSP", () => {
  it("never answers one site with another site's provider", async () => {
    state.providers.set("site-a", "recaptcha");
    state.providers.set("site-b", "none");

    state.siteId = "site-a";
    await expect(getCaptchaProviderForCsp()).resolves.toBe("recaptcha");
    state.siteId = "site-b";
    await expect(getCaptchaProviderForCsp()).resolves.toBe("none");
    state.siteId = "site-a";
    await expect(getCaptchaProviderForCsp()).resolves.toBe("recaptcha");
  });
});
