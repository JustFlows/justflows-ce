// SPDX-License-Identifier: MIT
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  requestBodyError,
  requestBodyErrorMessage,
} from "../../../src/lib/http/request-body-error.js";

/** Real body-parser errors, captured as the global error handler receives them. */
describe("requestBodyError", () => {
  let server: Server;
  let base = "";
  let captured: unknown;

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: "1kb" }));
    app.post("/echo", (_req, res) => {
      res.json({ ok: true });
    });
    app.use(
      (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        captured = err;
        res.status(500).end();
      },
    );
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  async function post(body: string): Promise<unknown> {
    captured = undefined;
    await fetch(`${base}/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    return captured;
  }

  it("recognizes malformed JSON as a 400 and exposes only its type", async () => {
    const password = "correct-horse-battery-staple";
    const err = await post(`"email":"a@example.test","password":"${password}"`);
    /** The raw error does hold the password, which is why it must not be logged. */
    expect(
      JSON.stringify({ body: (err as { body?: unknown }).body, message: (err as Error).message }),
    ).toContain(password);
    const result = requestBodyError(err);
    expect(result).toEqual({ status: 400, type: "entity.parse.failed" });
    expect(JSON.stringify(result)).not.toContain(password);
    expect(requestBodyErrorMessage(result!)).toBe("Invalid request body");
  });

  it("recognizes an oversized body as a 413", async () => {
    const result = requestBodyError(await post(JSON.stringify({ text: "x".repeat(4096) })));
    expect(result).toEqual({ status: 413, type: "entity.too.large" });
    expect(requestBodyErrorMessage(result!)).toBe("Request body too large");
  });

  it("leaves other errors to the normal handler", () => {
    expect(requestBodyError(new Error("boom"))).toBeNull();
    expect(requestBodyError({ type: "not-a-body-error", status: 400 })).toBeNull();
    expect(requestBodyError(null)).toBeNull();
    expect(requestBodyError("entity.parse.failed")).toBeNull();
  });

  it("keeps a body error in the 4xx range", () => {
    expect(requestBodyError({ type: "request.aborted", status: 500 })).toEqual({
      status: 400,
      type: "request.aborted",
    });
  });
});
