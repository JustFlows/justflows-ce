import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilesystemCache } from "../../src/filesystem.js";
import { JfCache } from "../../src/jf-cache.js";
import { MemoryCache } from "../../src/memory.js";

let dir = "";

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "jf-cache-purge-"));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function jsonFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...(await jsonFiles(full)));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

describe("purging expired cache files", () => {
  it("deletes only expired files, in site shards too, and keeps entries without expiry", async () => {
    const cache = new FilesystemCache(dir, 60, { ttlMs: 0 });
    await cache.set("old", "x".repeat(10_000), 1);
    await cache.set("site:11111111-1111-4111-8111-111111111111:page", "y", 1);
    await cache.set("fresh", "z", 3600);
    await cache.set("forever", "w", 0);
    expect(await jsonFiles(dir)).toHaveLength(4);

    const removed = await cache.purgeExpired(Date.now() + 5_000);

    expect(removed).toBe(2);
    expect(await jsonFiles(dir)).toHaveLength(2);
    expect(await cache.get("fresh")).toBe("z");
    expect(await cache.get("forever")).toBe("w");
  });

  it("reads entries written in the old format", async () => {
    const cache = new FilesystemCache(dir, 60, { ttlMs: 0 });
    await cache.set("k", "v", 1);
    const [file] = await jsonFiles(dir);
    await fs.writeFile(file!, JSON.stringify({ key: "k", value: "v", expiresAt: 1 }, null, 2));
    expect(await cache.purgeExpired()).toBe(1);
  });

  it("is reachable through JfCache, and a backend without it reports nothing", async () => {
    const memory = new MemoryCache(60);
    await memory.set("k", "v", 1);
    const jf = new JfCache(memory, true);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(await jf.purgeExpired()).toBe(1);
    const bare = new JfCache({ get: async () => undefined, set: async () => {}, delete: async () => {}, invalidate: async () => {}, clear: async () => {}, has: async () => false }, true);
    expect(await bare.purgeExpired()).toBe(0);
  });
});
