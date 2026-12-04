// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Packages published to npmjs.org by
 * `.github/workflows/publish-packages.yml`, keyed by their tag prefix.
 * A tag `sdk-v1.2.0` publishes `packages/sdk` at version 1.2.0.
 */
export const PUBLISHED_PACKAGES = {
  sdk: "packages/sdk",
  "admin-bridge": "packages/admin-bridge",
};

/**
 * The public npm registry. Every published package must name it in
 * `publishConfig`, with public access and provenance, so `npm install` works
 * without a token and each release links to the commit it was built from.
 */
export const NPM_REGISTRY = "https://registry.npmjs.org/";

const TAG = /^(?<prefix>[a-z][a-z-]*)-v(?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/**
 * Checks a release tag against the package it names and returns what the
 * workflow needs to publish it. Throws when the tag is malformed, names no
 * published package, or does not match the package's version and publish
 * settings, so a mistyped tag never publishes anything.
 *
 * @param {string} tag Tag name, such as `sdk-v1.2.0`.
 * @param {(dir: string) => Record<string, unknown>} readManifest Reads `<dir>/package.json`.
 * @returns {{ dir: string, name: string, version: string }}
 */
export function resolvePackageTag(tag, readManifest) {
  const match = TAG.exec(tag);
  if (!match?.groups)
    throw new Error(`"${tag}" is not a package release tag (expected <package>-v<semver>)`);
  const { prefix, version } = match.groups;
  const dir = PUBLISHED_PACKAGES[prefix];
  if (!dir)
    throw new Error(
      `"${prefix}" is not a published package; known: ${Object.keys(PUBLISHED_PACKAGES).join(", ")}`,
    );

  const manifest = readManifest(dir);
  if (manifest.version !== version) {
    throw new Error(
      `${dir}/package.json is at ${String(manifest.version)}, but the tag says ${version}`,
    );
  }
  if (manifest.private === true) throw new Error(`${dir}/package.json is private`);
  if (typeof manifest.name !== "string" || !manifest.name.startsWith("@justflows/")) {
    throw new Error(`${dir}/package.json must be in the @justflows scope`);
  }
  const publish =
    /** @type {{ registry?: string, access?: string, provenance?: boolean } | undefined} */ (
      manifest.publishConfig
    );
  if (publish?.registry !== NPM_REGISTRY) {
    throw new Error(`${dir}/package.json publishConfig.registry must be ${NPM_REGISTRY}`);
  }
  if (publish.access !== "public" || publish.provenance !== true) {
    throw new Error(`${dir}/package.json publishConfig needs access "public" and provenance true`);
  }
  return { dir, name: manifest.name, version };
}

/** CLI: prints `dir=`, `name=` and `version=` lines for `$GITHUB_OUTPUT`. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  try {
    const result = resolvePackageTag(process.argv[2] ?? "", (dir) =>
      JSON.parse(fs.readFileSync(path.join(root, dir, "package.json"), "utf8")),
    );
    for (const [key, value] of Object.entries(result)) console.log(`${key}=${value}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
