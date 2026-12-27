// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { pluginClientIp } from "../../../src/lib/plugins/plugin-http.js";
import { wireRequest } from "../../../src/lib/plugins/sandbox/sandboxed-plugin.js";

describe("the visitor address a plugin route sees", () => {
  it("is the address the host resolved, never a client-sent x-forwarded-for", async () => {
    const req = { ip: "203.0.113.7", headers: { "x-forwarded-for": "198.51.100.1" }, socket: { remoteAddress: "10.0.0.2" } };
    expect(await pluginClientIp(req)).toBe("203.0.113.7");
  });

  it("falls back to the socket, and is absent when nothing is known", async () => {
    expect(await pluginClientIp({ socket: { remoteAddress: "192.0.2.4" } })).toBe("192.0.2.4");
    expect(await pluginClientIp({})).toBeUndefined();
  });

  it("reaches a sandboxed plugin too", () => {
    const wired = wireRequest({ method: "GET", path: "/", query: {}, params: {}, body: null, headers: {}, session: null, clientIp: "203.0.113.7" });
    expect(wired["clientIp"]).toBe("203.0.113.7");
  });
});
