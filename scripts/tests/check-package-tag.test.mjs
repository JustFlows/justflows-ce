// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { NPM_REGISTRY, PUBLISHED_PACKAGES, resolvePackageTag } from "../check-package-tag.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const readManifest = (dir) =>
  JSON.parse(fs.readFileSync(path.join(root, dir, "package.json"), "utf8"));

/** A manifest stub that passes every check, for testing one failure at a time. */
const valid =
  (overrides = {}) =>
  () => ({
    name: "@justflows/sdk",
    version: "1.2.0",
    publishConfig: { registry: NPM_REGISTRY, access: "public", provenance: true },
    ...overrides,
  });

test("every published package can be released from its current version", () => {
  for (const [prefix, dir] of Object.entries(PUBLISHED_PACKAGES)) {
    const { version } = readManifest(dir);
    const result = resolvePackageTag(`${prefix}-v${version}`, readManifest);
    assert.equal(result.dir, dir);
    assert.equal(result.version, version);
    assert.match(result.name, /^@justflows\//);
  }
});

test("published packages ship only their build and link back to this repo", () => {
  for (const dir of Object.values(PUBLISHED_PACKAGES)) {
    const manifest = readManifest(dir);
    assert.deepEqual(manifest.files, ["dist"], `${dir} files`);
    assert.equal(manifest.repository?.directory, dir, `${dir} repository.directory`);
    const repository = new URL(String(manifest.repository?.url ?? ""));
    const pathname = repository.pathname.endsWith(".git")
      ? repository.pathname.slice(0, -4)
      : repository.pathname;
    assert.equal(repository.hostname, "github.com", `${dir} repository.url`);
    assert.equal(pathname, "/JustFlows/justflows-ce-development", `${dir} repository.url`);
    for (const [dep, range] of Object.entries(manifest.dependencies ?? {})) {
      assert.doesNotMatch(String(range), /^(workspace|file|link):/, `${dir} dependency ${dep}`);
    }
  }
});

test("published packages have a README that works on npmjs.com", () => {
  for (const dir of Object.values(PUBLISHED_PACKAGES)) {
    const file = path.join(root, dir, "README.md");
    assert.ok(fs.existsSync(file), `${dir}/README.md`);
    const readme = fs.readFileSync(file, "utf8");
    /** npm shows the README outside the repo, so a relative link leads nowhere. */
    const relative = [...readme.matchAll(/\]\((?!https?:|#)([^)]+)\)/g)].map((m) => m[1]);
    assert.deepEqual(relative, [], `${dir}/README.md relative links`);
  }
});

test("SDK_VERSION matches the SDK package version", () => {
  const source = fs.readFileSync(path.join(root, "packages/sdk/src/version.ts"), "utf8");
  const declared = /SDK_VERSION = "([^"]+)"/.exec(source)?.[1];
  assert.equal(declared, readManifest("packages/sdk").version);
});

test("a tag must match the package version", () => {
  assert.throws(
    () => resolvePackageTag("sdk-v1.3.0", valid()),
    /at 1\.2\.0, but the tag says 1\.3\.0/,
  );
});

test("malformed tags and unknown packages are refused", () => {
  assert.throws(() => resolvePackageTag("v1.2.0", valid()), /not a package release tag/);
  assert.throws(() => resolvePackageTag("sdk-1.2.0", valid()), /not a package release tag/);
  assert.throws(
    () => resolvePackageTag("sdk-v1.2.0;rm -rf /", valid()),
    /not a package release tag/,
  );
  assert.throws(() => resolvePackageTag("core-v1.2.0", valid()), /not a published package/);
});

test("private, unscoped, non-public or wrong-registry manifests are refused", () => {
  assert.throws(() => resolvePackageTag("sdk-v1.2.0", valid({ private: true })), /is private/);
  assert.throws(() => resolvePackageTag("sdk-v1.2.0", valid({ name: "sdk" })), /@justflows scope/);
  assert.throws(
    () => resolvePackageTag("sdk-v1.2.0", valid({ publishConfig: undefined })),
    /publishConfig\.registry/,
  );
  assert.throws(
    () =>
      resolvePackageTag(
        "sdk-v1.2.0",
        valid({ publishConfig: { registry: "https://npm.pkg.github.com" } }),
      ),
    /publishConfig\.registry/,
  );
  assert.throws(
    () =>
      resolvePackageTag(
        "sdk-v1.2.0",
        valid({
          publishConfig: { registry: NPM_REGISTRY, access: "restricted", provenance: true },
        }),
      ),
    /access "public" and provenance/,
  );
  assert.throws(
    () =>
      resolvePackageTag(
        "sdk-v1.2.0",
        valid({ publishConfig: { registry: NPM_REGISTRY, access: "public" } }),
      ),
    /access "public" and provenance/,
  );
});

test("prerelease tags are accepted", () => {
  const result = resolvePackageTag("sdk-v1.3.0-beta.1", valid({ version: "1.3.0-beta.1" }));
  assert.equal(result.version, "1.3.0-beta.1");
});
