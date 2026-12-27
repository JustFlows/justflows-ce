// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";

/** Counts the PBKDF2 runs, calling through to the real one. */
const calls = vi.hoisted(() => ({ iterations: [] as number[] }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    pbkdf2: (...args: Parameters<typeof actual.pbkdf2>) => {
      calls.iterations.push(args[2]);
      return actual.pbkdf2(...args);
    },
  };
});

const { ITERATIONS, hashPassword, verifyPassword } = await import("../../../src/lib/auth/password.js");

describe("verifyPassword without a usable hash", () => {
  it("does the same hashing work as a real check before answering false", async () => {
    const real = await hashPassword("correct horse");
    calls.iterations = [];
    expect(await verifyPassword("guess", real)).toBe(false);
    expect(await verifyPassword("guess", "")).toBe(false);
    expect(await verifyPassword("guess", "not-a-hash")).toBe(false);
    expect(calls.iterations).toEqual([ITERATIONS, ITERATIONS, ITERATIONS]);
  });
});
