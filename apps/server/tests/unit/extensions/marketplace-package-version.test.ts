// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { assertPackageVersionMatches } from "../../../src/lib/extensions/marketplace-package.js";

/**
 * A package's signature binds the version in its own manifest. Without this
 * check, a validly signed older release served under a newer listing was
 * installed as an "update".
 */
describe("assertPackageVersionMatches", () => {
  it("accepts the requested version", () => {
    expect(() => assertPackageVersionMatches("1.2.0", "1.2.0")).not.toThrow();
    expect(() => assertPackageVersionMatches("1.2.0", "1.2.0", "1.1.0")).not.toThrow();
  });

  it("refuses an archive whose version is not the requested one", () => {
    expect(() => assertPackageVersionMatches("1.0.0", "1.2.0")).toThrow(
      expect.objectContaining({
        status: 409,
        body: expect.objectContaining({ code: "package_version_mismatch" }),
      }),
    );
    expect(() => assertPackageVersionMatches("1.2.0+build", "1.2.0")).toThrow();
  });

  it("refuses an update archive that is not newer than the installed version", () => {
    expect(() => assertPackageVersionMatches("1.1.0", "1.1.0", "1.1.0")).toThrow(
      expect.objectContaining({
        body: expect.objectContaining({ code: "extension_downgrade_blocked" }),
      }),
    );
    expect(() => assertPackageVersionMatches("1.0.0", "1.0.0", "1.1.0")).toThrow(
      expect.objectContaining({
        body: expect.objectContaining({ code: "extension_downgrade_blocked" }),
      }),
    );
  });
});
