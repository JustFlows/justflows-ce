import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilesystemCache } from "../../src/filesystem.js";

let dir = "";

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "jf-cache-tier-"));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

async function onlyFile(): Promise<string> {
  const [name] = (await fs.readdir(dir)).filter((entry) => entry.endsWith(".json"));
  return path.join(dir, name!);
}

describe("filesystem cache memory tier", () => {
  it("answers a hot key from memory and hands out fresh objects", async () => {
    const cache = new FilesystemCache(dir, 60);
    await cache.set("headers", { list: [1] });
    const readFile = vi.spyOn(fs, "readFile");
    const first = await cache.get<{ list: number[] }>("headers");
    first!.list.push(2);
    expect(await cache.get("headers")).toEqual({ list: [1] });
    expect(readFile).not.toHaveBeenCalled();
  });

  it("writes the same file format as before", async () => {
    const cache = new FilesystemCache(dir, 60);
    await cache.set("k", { a: "b" });
    const stored = JSON.parse(await fs.readFile(await onlyFile(), "utf8"));
    expect(stored).toMatchObject({ key: "k", value: { a: "b" } });
    expect(typeof stored.expiresAt).toBe("number");
  });

  it("reads the file again once the memory copy is older than its TTL", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const cache = new FilesystemCache(dir, 60, { ttlMs: 1_000 });
    await cache.set("k", "old");
    const file = await onlyFile();
    const entry = JSON.parse(await fs.readFile(file, "utf8"));
    await fs.writeFile(file, JSON.stringify({ ...entry, value: "from another process" }));
    expect(await cache.get("k")).toBe("old");
    vi.setSystemTime(Date.now() + 1_500);
    expect(await cache.get("k")).toBe("from another process");
  });

  it("forgets deleted and invalidated keys at once", async () => {
    const cache = new FilesystemCache(dir, 60);
    await cache.set("content:a", 1);
    await cache.set("menus:a", 2);
    await cache.invalidate("content:");
    expect(await cache.get("content:a")).toBeUndefined();
    await cache.delete("menus:a");
    expect(await cache.get("menus:a")).toBeUndefined();
    await cache.set("x", 3);
    await cache.clear();
    expect(await cache.get("x")).toBeUndefined();
  });

  it("does not refill memory from a read that raced a delete", async () => {
    const cache = new FilesystemCache(dir, 60);
    const original = fs.readFile;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await cache.set("k", "v");
    /** Start from disk, as another process or an expired memory copy would. */
    (cache as unknown as { memory: { clear(): void } }).memory.clear();
    vi.spyOn(fs, "readFile").mockImplementationOnce(async (...args: Parameters<typeof original>) => {
      const raw = await original(...args);
      await gate;
      return raw;
    });
    const pending = cache.get("k");
    await cache.delete("k");
    release();
    await pending;
    expect(await cache.get("k")).toBeUndefined();
  });

  it("can be turned off", async () => {
    const cache = new FilesystemCache(dir, 60, { ttlMs: 0 });
    await cache.set("k", "v");
    const readFile = vi.spyOn(fs, "readFile");
    expect(await cache.get("k")).toBe("v");
    expect(readFile).toHaveBeenCalled();
  });
});
