import { describe, expect, it } from "vitest";
import { MemoryCache } from "../../src/memory.js";

describe("MemoryCache limits", () => {
  it("stays within its byte budget, newest entries kept", async () => {
    const cache = new MemoryCache(60, { maxBytes: 1_000 });
    for (let i = 0; i < 50; i += 1) await cache.set(`page:${i}`, "x".repeat(100));
    expect(cache.usage().bytes).toBeLessThanOrEqual(1_000);
    expect(await cache.get("page:49")).toBe("x".repeat(100));
    expect(await cache.get("page:0")).toBeUndefined();
  });

  it("stays within its entry limit", async () => {
    const cache = new MemoryCache(60, { maxEntries: 3 });
    for (let i = 0; i < 10; i += 1) await cache.set(`k${i}`, i);
    expect(cache.usage().entries).toBe(3);
  });

  it("still invalidates by prefix", async () => {
    const cache = new MemoryCache(60);
    await cache.set("content:a", 1);
    await cache.set("menus:a", 2);
    await cache.invalidate("content:");
    expect(await cache.get("content:a")).toBeUndefined();
    expect(await cache.get("menus:a")).toBe(2);
  });
});
