// SPDX-License-Identifier: MIT

import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetRequestMemo, requestMemo, runWithRequestMemo } from "../../../src/lib/runtime/request-memo.js";

function request() {
  let close = () => {};
  const run = <T>(fn: () => T) => runWithRequestMemo((listener) => { close = listener; }, fn);
  return { run, close: () => close() };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("request memo", () => {
  it("reads once per request and again in the next request", async () => {
    const read = vi.fn(async () => "value");
    const first = request();
    await first.run(async () => {
      await requestMemo("k", read);
      await requestMemo("k", read);
    });
    expect(read).toHaveBeenCalledTimes(1);

    await request().run(() => requestMemo("k", read));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads every time outside a request and after the response closed", async () => {
    const read = vi.fn(async () => "value");
    await requestMemo("k", read);
    await requestMemo("k", read);
    expect(read).toHaveBeenCalledTimes(2);

    const req = request();
    await req.run(async () => {
      await requestMemo("k", read);
      req.close();
      await requestMemo("k", read);
    });
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("forgets keys by prefix after a write and forgets failures", async () => {
    const read = vi.fn(async () => "value");
    const failing = vi.fn(async () => {
      throw new Error("down");
    });
    await request().run(async () => {
      await requestMemo("languages:a", read);
      forgetRequestMemo("languages:");
      await requestMemo("languages:a", read);
      await expect(requestMemo("theme:a", failing)).rejects.toThrow("down");
      await expect(requestMemo("theme:a", failing)).rejects.toThrow("down");
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it("stops memoizing in a long-lived response", async () => {
    vi.useFakeTimers();
    const read = vi.fn(async () => "value");
    await request().run(async () => {
      await requestMemo("k", read);
      vi.advanceTimersByTime(11_000);
      await requestMemo("k", read);
    });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
