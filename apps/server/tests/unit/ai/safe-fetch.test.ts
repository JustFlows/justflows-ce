// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertOutboundUrl, guardedFetch, OutboundUrlError, readLimited } from "../../../src/lib/ai/safe-fetch.js";

// Requests go through the connect-time pinned agent in production; route them
// back to the stubbed global fetch here.
vi.mock("../../../src/lib/security/pinned-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/security/pinned-fetch.js")>()),
  pinnedFetch: (url: URL | string, { allowPrivate: _allowPrivate, ...init }: RequestInit & { allowPrivate?: boolean } = {}) =>
    fetch(url, init),
}));


afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SSRF guard for agent fetches", () => {
  it("rejects loopback, private, link-local and metadata addresses", async () => {
    for (const url of [
      "http://127.0.0.1/x",
      "http://localhost/x",
      "http://10.0.0.5/x",
      "http://192.168.1.1/x",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/x",
      "http://printer.local/x",
    ]) {
      await expect(assertOutboundUrl(url), url).rejects.toBeInstanceOf(OutboundUrlError);
    }
  });

  it("rejects credentials, odd schemes and non-standard ports", async () => {
    await expect(assertOutboundUrl("https://user:pw@93.184.216.34/")).rejects.toThrow(/Credentials/);
    await expect(assertOutboundUrl("file:///etc/passwd")).rejects.toThrow(/HTTP or HTTPS/);
    await expect(assertOutboundUrl("http://93.184.216.34:8080/")).rejects.toThrow(/ports 80 and 443/);
  });

  it("allows a private address only when explicitly permitted (admin-approved provider URLs)", async () => {
    await expect(assertOutboundUrl("http://localhost:11434/v1", true)).resolves.toBeInstanceOf(URL);
  });

  it("re-validates every redirect hop", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(guardedFetch("https://93.184.216.34/image.jpg")).rejects.toBeInstanceOf(OutboundUrlError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps credentials on a same-origin redirect and drops them on another origin", async () => {
    const seen: Headers[] = [];
    const fetchMock = vi.fn(async (url: URL | string, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      const href = String(url);
      if (href.endsWith("/start")) return new Response(null, { status: 302, headers: { location: "/moved" } });
      if (href.endsWith("/moved")) return new Response(null, { status: 302, headers: { location: "https://93.184.216.35/elsewhere" } });
      return new Response("ok");
    });
    vi.stubGlobal("fetch", fetchMock);
    const response = await guardedFetch("https://93.184.216.34/start", {
      headers: { authorization: "Bearer secret", "x-api-key": "key", cookie: "a=b", accept: "application/json" },
    });
    expect(await response.text()).toBe("ok");
    expect(seen[1]?.get("authorization")).toBe("Bearer secret");
    expect(seen[1]?.get("x-api-key")).toBe("key");
    expect(seen[2]?.get("authorization")).toBeNull();
    expect(seen[2]?.get("x-api-key")).toBeNull();
    expect(seen[2]?.get("cookie")).toBeNull();
    expect(seen[2]?.get("accept")).toBe("application/json");
  });

  it("refuses a redirect from https to http", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://93.184.216.34/plain" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(guardedFetch("https://93.184.216.34/start")).rejects.toThrow(/https to http/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses bodies over the size limit", async () => {
    const big = new Response(new Uint8Array(2048), { headers: { "content-length": "2048" } });
    await expect(readLimited(big, 1024)).rejects.toThrow(/larger than/);
    const streamed = new Response(new Uint8Array(2048));
    await expect(readLimited(streamed, 1024)).rejects.toThrow(/larger than/);
  });
});
