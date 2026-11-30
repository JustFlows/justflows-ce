// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const original = window.fetch;
let server: ReturnType<typeof vi.fn>;
let calls = 0;

async function freshClient() {
  vi.resetModules();
  window.fetch = server as unknown as typeof window.fetch;
  const mod = await import("../../src/fetch-client");
  mod.installCsrfFetch();
  return mod;
}

beforeEach(() => {
  calls = 0;
  server = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    if (init?.method && init.method !== "GET") return new Response("{}", { status: 200 });
    return new Response(JSON.stringify({ n: calls }), { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  vi.useRealTimers();
  window.fetch = original;
});

describe("admin request cache", () => {
  it("serves reference data once and hands each caller its own body", async () => {
    await freshClient();
    const [a, b] = await Promise.all([fetch("/api/content-types"), fetch("/api/content-types")]);
    expect(await a.json()).toEqual({ n: 1 });
    expect(await b.json()).toEqual({ n: 1 });
    expect(await (await fetch("/api/content-types")).json()).toEqual({ n: 1 });
    expect(server).toHaveBeenCalledTimes(1);
  });

  it("keeps other endpoints and no-store reads fresh", async () => {
    await freshClient();
    await fetch("/api/settings");
    await fetch("/api/settings");
    await fetch("/api/roles", { cache: "no-store" });
    await fetch("/api/roles", { cache: "no-store" });
    expect(server).toHaveBeenCalledTimes(4);
  });

  it("drops the cache on any write", async () => {
    await freshClient();
    await fetch("/api/languages/active");
    await fetch("/api/languages", { method: "POST", body: "{}" });
    expect(await (await fetch("/api/languages/active")).json()).toEqual({ n: 3 });
  });

  it("does not keep a read that raced a write", async () => {
    await freshClient();
    let release!: () => void;
    server.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { release = resolve; });
      calls += 1;
      return new Response(JSON.stringify({ n: "stale" }), { status: 200 });
    });
    const racing = fetch("/api/roles");
    await fetch("/api/roles", { method: "PUT", body: "{}" });
    release();
    await racing;
    expect(await (await fetch("/api/roles")).json()).not.toEqual({ n: "stale" });
  });

  it("expires after a minute and never keeps an error", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await freshClient();
    server.mockResolvedValueOnce(new Response("nope", { status: 500 }));
    await fetch("/api/blocks");
    await fetch("/api/blocks");
    expect(server).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 61_000);
    await fetch("/api/blocks");
    expect(server).toHaveBeenCalledTimes(3);
  });

  it("lets one caller abort without failing the others", async () => {
    await freshClient();
    const controller = new AbortController();
    const aborted = fetch("/api/taxonomies", { signal: controller.signal });
    const other = fetch("/api/taxonomies");
    controller.abort();
    await expect(aborted).rejects.toBeDefined();
    expect((await other).ok).toBe(true);
  });
});
