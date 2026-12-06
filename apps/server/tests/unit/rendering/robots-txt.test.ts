// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const filter = vi.fn();
const has = vi.fn();
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({ has: (name: string) => has(name), applyFilter: (...args: unknown[]) => filter(...args) }),
}));

import { buildRobotsTxt, ROBOTS_TXT_MAX_BYTES } from "../../../src/lib/rendering/robots-txt.js";

const site = { siteId: "site-a", origin: "https://example.test", discouraged: false };

beforeEach(() => {
  filter.mockReset();
  has.mockReset();
  has.mockImplementation((name: string) => name === "seo.robotsTxt");
});

describe("robots.txt", () => {
  it("allows everything and names the sitemap without plugins", async () => {
    has.mockReturnValue(false);
    expect(await buildRobotsTxt(site)).toBe("User-agent: *\nAllow: /\nSitemap: https://example.test/sitemap.xml\n");
  });

  it("lets a plugin add rules through seo.robotsTxt", async () => {
    filter.mockImplementation(async (_name: string, body: string) => `${body}\nUser-agent: GPTBot\nDisallow: /`);
    const body = await buildRobotsTxt(site);
    expect(filter).toHaveBeenCalledWith("seo.robotsTxt", expect.stringContaining("Allow: /"), { siteId: "site-a", origin: "https://example.test" });
    expect(body).toBe("User-agent: *\nAllow: /\nSitemap: https://example.test/sitemap.xml\n\nUser-agent: GPTBot\nDisallow: /\n");
  });

  it("blocks every crawler without asking plugins while the site discourages search engines", async () => {
    expect(await buildRobotsTxt({ ...site, discouraged: true })).toBe("User-agent: *\nDisallow: /\n");
    expect(filter).not.toHaveBeenCalled();
  });

  it("keeps the host's rules when a handler fails or returns no text", async () => {
    filter.mockRejectedValueOnce(new Error("boom"));
    expect(await buildRobotsTxt(site)).toContain("Allow: /");
    filter.mockResolvedValueOnce(42);
    expect(await buildRobotsTxt(site)).toContain("Allow: /");
    filter.mockResolvedValueOnce("   ");
    expect(await buildRobotsTxt(site)).toContain("Allow: /");
  });

  it("strips control characters and caps the size at whole lines", async () => {
    filter.mockResolvedValueOnce("User-agent: *\u0000\r\nDisallow: /a\n");
    expect(await buildRobotsTxt(site)).toBe("User-agent: *\nDisallow: /a\n");
    filter.mockResolvedValueOnce("Disallow: /x\n".repeat(30_000));
    const big = await buildRobotsTxt(site);
    expect(Buffer.byteLength(big)).toBeLessThanOrEqual(ROBOTS_TXT_MAX_BYTES);
    expect(big.endsWith("Disallow: /x\n")).toBe(true);
  });
});
