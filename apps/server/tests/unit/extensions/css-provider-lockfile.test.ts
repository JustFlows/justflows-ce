// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cssProviderBuildKey,
  readProviderLockfile,
} from "../../../src/lib/extensions/css-provider-install.js";

/**
 * A provider build runs code from npm. It must come from the lockfile the
 * provider package ships (and its signature covers), never from whatever the
 * registry resolves at install time.
 */
const repoRoot = path.resolve(__dirname, "../../../../..");
const entry = (name: string) => ({
  version: "1.0.0",
  resolved: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`,
  integrity: "sha512-AAAA",
});

describe("CSS provider lockfiles", () => {
  let dir: string;
  const manifest = () => ({ id: "acme.css", dependencies: { left: "1.0.0" }, bundledPath: dir });
  const write = (lock: unknown) =>
    fs.writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify(lock));
  const lockWith = (
    packages: Record<string, unknown>,
    rootDeps: Record<string, string> = { left: "1.0.0" },
  ) => ({
    lockfileVersion: 3,
    packages: { "": { name: "justflows-css-provider-build", dependencies: rootDeps }, ...packages },
  });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "jf-css-lock-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("accepts a lockfile that pins every package to a registry download with integrity", () => {
    write(lockWith({ "node_modules/left": entry("left"), "node_modules/right": entry("right") }));
    expect(readProviderLockfile(manifest())).toContain("node_modules/left");
  });

  it("refuses a provider with npm dependencies and no lockfile", () => {
    expect(() => readProviderLockfile(manifest())).toThrow(/no package-lock\.json/);
  });

  it("refuses a lockfile for other dependencies", () => {
    write(lockWith({ "node_modules/left": entry("left") }, { left: "2.0.0" }));
    expect(() => readProviderLockfile(manifest())).toThrow(/does not match/);
  });

  it("refuses a package without an integrity hash, a link, or a non-https source", () => {
    write(lockWith({ "node_modules/left": { ...entry("left"), integrity: undefined } }));
    expect(() => readProviderLockfile(manifest())).toThrow(/does not pin "node_modules\/left"/);
    write(lockWith({ "node_modules/left": { ...entry("left"), link: true } }));
    expect(() => readProviderLockfile(manifest())).toThrow(/does not pin/);
    write(
      lockWith({
        "node_modules/left": { ...entry("left"), resolved: "git+ssh://example.com/left.git" },
      }),
    );
    expect(() => readProviderLockfile(manifest())).toThrow(/does not pin/);
  });

  it("refuses an old lockfile format", () => {
    write({ lockfileVersion: 1, dependencies: {} });
    expect(() => readProviderLockfile(manifest())).toThrow(/version 2 or later/);
  });

  it("starts a new build when the lockfile changes", () => {
    write(lockWith({ "node_modules/left": entry("left") }));
    const first = cssProviderBuildKey(manifest());
    write(lockWith({ "node_modules/left": { ...entry("left"), integrity: "sha512-BBBB" } }));
    expect(cssProviderBuildKey(manifest())).not.toBe(first);
  });

  it("passes for every bundled provider", () => {
    const providers = path.join(repoRoot, "css-providers");
    for (const name of fs.readdirSync(providers)) {
      const bundledPath = path.join(providers, name);
      const raw = JSON.parse(
        fs.readFileSync(path.join(bundledPath, "justflows.json"), "utf8"),
      ) as Record<string, unknown>;
      const deps = (raw.dependencies ?? raw.npmDependencies ?? {}) as Record<string, string>;
      if (Object.keys(deps).length === 0) continue;
      expect(() => readProviderLockfile({ ...raw, bundledPath }), name).not.toThrow();
    }
  });
});
