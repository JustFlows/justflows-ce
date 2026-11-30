import { describe, expect, it } from "vitest";
import { estimateBytes, LruStore } from "../../src/lru.js";

describe("LruStore", () => {
  it("drops the least recently used entry past the entry limit", () => {
    const store = new LruStore<string>({ maxEntries: 2, maxBytes: 1_000 });
    store.set("a", "1", 1, null);
    store.set("b", "2", 1, null);
    store.get("a");
    store.set("c", "3", 1, null);
    expect(store.get("a")).toBe("1");
    expect(store.get("b")).toBeUndefined();
    expect(store.get("c")).toBe("3");
  });

  it("drops entries until it fits the byte budget and never keeps an oversized value", () => {
    const store = new LruStore<string>({ maxEntries: 100, maxBytes: 10 });
    store.set("a", "x", 6, null);
    store.set("b", "y", 6, null);
    expect(store.get("a")).toBeUndefined();
    expect(store.totalBytes).toBe(6);
    store.set("huge", "z", 11, null);
    expect(store.get("huge")).toBeUndefined();
    expect(store.get("b")).toBe("y");
  });

  it("replacing a key keeps the byte count right", () => {
    const store = new LruStore<string>({ maxEntries: 10, maxBytes: 100 });
    store.set("a", "x", 40, null);
    store.set("a", "y", 10, null);
    expect(store.totalBytes).toBe(10);
    store.delete("a");
    expect(store.totalBytes).toBe(0);
  });

  it("expires entries on read and on a sweep", () => {
    const store = new LruStore<string>({ maxEntries: 10, maxBytes: 100 });
    store.set("a", "x", 1, 1_000);
    store.set("b", "y", 1, 5_000);
    expect(store.get("a", 2_000)).toBeUndefined();
    store.purgeExpired(6_000);
    expect(store.size).toBe(0);
  });

  it("estimates strings and objects by their length", () => {
    expect(estimateBytes("abcd")).toBe(8);
    expect(estimateBytes({ a: 1 })).toBe(14);
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(estimateBytes(cyclic)).toBe(1024);
  });
});
