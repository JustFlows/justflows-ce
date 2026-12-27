// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { stripTrailingSlashes } from "../../../src/lib/http/trailing-slashes.js";
import { buildInstallDetailsEmail } from "../../../src/lib/installation/install-mail.js";
import { validateCustomCode } from "../../../src/lib/custom-code/custom-code.js";

/** A run long enough that a backtracking trim takes seconds; a linear one takes milliseconds. */
const RUN = 100_000;

function timed<T>(fn: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
}

describe("linear trims", () => {
  it("strips trailing slashes only", () => {
    expect(stripTrailingSlashes("https://a.example///")).toBe("https://a.example");
    expect(stripTrailingSlashes("/a/b")).toBe("/a/b");
    expect(stripTrailingSlashes("///")).toBe("");
  });

  it("builds the install email quickly for a site address full of slashes", () => {
    const siteUrl = `https://a.example${"/".repeat(RUN)}x`;
    const { value, ms } = timed(() =>
      buildInstallDetailsEmail({
        to: "admin@example.com",
        siteName: "Acme",
        siteUrl,
        locale: "en-US",
        localeName: "English",
        username: "admin",
        email: "admin@example.com",
        password: "super-secret-password",
        dbDriver: "mysql",
        dbHost: "localhost",
        dbPort: 3306,
        dbName: "justflows",
        dbUser: "db_user",
      }),
    );
    expect(value.text).toContain("Acme");
    expect(ms).toBeLessThan(1000);
  });

  it("accepts a custom-code origin written with trailing slashes", async () => {
    const result = await validateCustomCode({ safeMode: false, allowedOrigins: ["https://cdn.example.com///"], snippets: [] });
    expect(result.errors).toEqual([]);
    expect(result.config?.allowedOrigins).toEqual(["https://cdn.example.com"]);
  });
});
