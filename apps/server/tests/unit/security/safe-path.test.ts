// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolvePathUnderBase } from "../../../src/lib/security/safe-path.js";

describe("resolvePathUnderBase", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "jf-safe-path-"));
    fs.mkdirSync(path.join(root, "real", "base"), { recursive: true });
    fs.mkdirSync(path.join(root, "outside"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("allows existing and new paths inside the base", () => {
    const base = path.join(root, "real", "base");
    fs.writeFileSync(path.join(base, "a.txt"), "");
    expect(resolvePathUnderBase(base, "a.txt")).toBe(path.join(base, "a.txt"));
    expect(resolvePathUnderBase(base, "new", "deep", "b.txt")).toBe(
      path.join(base, "new", "deep", "b.txt"),
    );
  });

  it("refuses traversal and a symlink that leads out, existing or not", () => {
    const base = path.join(root, "real", "base");
    expect(resolvePathUnderBase(base, "..", "x")).toBeNull();
    fs.symlinkSync(path.join(root, "outside"), path.join(base, "link"));
    expect(resolvePathUnderBase(base, "link")).toBeNull();
    expect(resolvePathUnderBase(base, "link", "not-yet.txt")).toBeNull();
  });

  /** macOS /var -> /private/var, or a symlinked hosting root: new paths used to be refused. */
  it("allows new paths when the base itself is reached through a symlink", () => {
    const viaLink = path.join(root, "via");
    fs.symlinkSync(path.join(root, "real"), viaLink);
    const base = path.join(viaLink, "base");
    expect(resolvePathUnderBase(base, "builds", "abc")).toBe(path.join(base, "builds", "abc"));
    expect(resolvePathUnderBase(path.join(viaLink, "not-created-yet"), "x")).toBe(
      path.join(viaLink, "not-created-yet", "x"),
    );
  });
});
