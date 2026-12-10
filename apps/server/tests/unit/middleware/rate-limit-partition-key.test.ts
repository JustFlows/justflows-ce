// SPDX-License-Identifier: MIT
import { readFileSync } from "node:fs";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { rateLimit } from "express-rate-limit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  rateLimitPartitionKeyMiddleware,
  stripRateLimitPartitionKey,
} from "../../../src/middleware/rate-limit-partition-key.js";

describe("stripRateLimitPartitionKey", () => {
  it("drops pk from every policy and keeps the rest", () => {
    expect(stripRateLimitPartitionKey('"public"; q=600; w=60; pk=:Y2UwNzAxYzM2Yzlh:')).toBe('"public"; q=600; w=60');
    expect(
      stripRateLimitPartitionKey('"public"; q=600; w=60; pk=:Y2Uw:, "search"; q=60; w=60; pk=:ODhk:'),
    ).toBe('"public"; q=600; w=60, "search"; q=60; w=60');
    expect(stripRateLimitPartitionKey('"public"; q=600; w=60')).toBe('"public"; q=600; w=60');
  });
});

/**
 * A shared cache replays these headers to every visitor, and pk is a short
 * unsalted hash of the client IP, so it must never leave the app.
 */
describe("rateLimitPartitionKeyMiddleware", () => {
  let server: Server;
  let origin = "";

  beforeAll(async () => {
    const app = express();
    app.use(rateLimitPartitionKeyMiddleware);
    const limit = (identifier: string, max: number) =>
      rateLimit({ windowMs: 60_000, limit: max, standardHeaders: "draft-8", legacyHeaders: false, identifier });
    app.get("/", limit("public", 600), (_req, res) => {
      res.type("html").send("ok");
    });
    app.get("/search", limit("public", 600), limit("search", 60), (_req, res) => {
      res.type("text").send("search");
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("sends the policy without the partition key", async () => {
    const res = await fetch(origin);
    expect(res.status).toBe(200);
    expect(res.headers.get("ratelimit-policy")).toBe('"public"; q=600; w=60');
    expect(res.headers.get("ratelimit")).toMatch(/^"public"; r=\d+; t=\d+$/);
  });

  it("keeps several named policies on one response", async () => {
    const res = await fetch(`${origin}/search`);
    const policy = res.headers.get("ratelimit-policy") ?? "";
    expect(policy).not.toContain("pk=");
    expect(policy).toContain('"public"; q=600; w=60');
    expect(policy).toContain('"search"; q=60; w=60');
  });
});

describe("server wiring", () => {
  it("mounts the middleware before the MCP hub and every rate limiter in server.ts", () => {
    const source = readFileSync(new URL("../../../src/server.ts", import.meta.url), "utf8");
    const mounted = source.indexOf("app.use(rateLimitPartitionKeyMiddleware)");
    expect(mounted).toBeGreaterThan(-1);
    expect(mounted).toBeLessThan(source.indexOf("app.use(mcpHub)"));
    expect(mounted).toBeLessThan(source.indexOf("rateLimit({"));
  });
});
