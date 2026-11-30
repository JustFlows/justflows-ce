// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { memoryLimitsFromEnv } from "../../../src/lib/cache/jf-cache.js";

describe("CACHE_MEMORY_MAX_MB", () => {
  it("sets the memory driver's byte budget within 8–4096 MB", () => {
    expect(memoryLimitsFromEnv({ CACHE_MEMORY_MAX_MB: "256" })).toEqual({ maxBytes: 256 * 1024 * 1024 });
    expect(memoryLimitsFromEnv({})).toEqual({});
    expect(memoryLimitsFromEnv({ CACHE_MEMORY_MAX_MB: "2" })).toEqual({});
    expect(memoryLimitsFromEnv({ CACHE_MEMORY_MAX_MB: "lots" })).toEqual({});
  });
});
