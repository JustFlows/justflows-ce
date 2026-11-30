// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  readBoundedJson,
  readBoundedText,
  ResponseTooLargeError,
} from "../../../src/lib/http/read-bounded.js";

/** A body streamed in chunks, with no Content-Length, like a hostile endpoint would send. */
function streamed(chunks: number, chunkBytes: number, onPull?: () => void): Response {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.();
      if (sent >= chunks) return controller.close();
      sent++;
      controller.enqueue(new Uint8Array(chunkBytes).fill(0x61));
    },
  });
  return new Response(body);
}

describe("readBounded", () => {
  it("reads a body within the limit", async () => {
    expect(await readBoundedJson(new Response(JSON.stringify({ ok: true })), 1024)).toEqual({
      ok: true,
    });
    expect(await readBoundedText(streamed(4, 100), 400)).toHaveLength(400);
  });

  it("refuses a declared Content-Length over the limit before reading", async () => {
    const res = new Response("x".repeat(10), { headers: { "content-length": "5000" } });
    await expect(readBoundedText(res, 1000)).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it("stops reading a streamed body as soon as it passes the limit", async () => {
    let pulls = 0;
    await expect(
      readBoundedText(
        streamed(1_000_000, 64 * 1024, () => pulls++),
        256 * 1024,
      ),
    ).rejects.toBeInstanceOf(ResponseTooLargeError);
    /** About five 64 KiB chunks, not a million: the rest is never pulled into memory. */
    expect(pulls).toBeLessThan(10);
  });
});
