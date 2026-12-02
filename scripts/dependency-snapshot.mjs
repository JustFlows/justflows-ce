// SPDX-License-Identifier: MIT
/**
 * Builds a GitHub dependency snapshot from `pnpm ls -r --json --depth Infinity`
 * and prints it. The dependency-submission workflow sends it to
 * `POST /repos/{owner}/{repo}/dependency-graph/snapshots`.
 *
 * Why: pnpm 12 writes pnpm-lock.yaml as two YAML documents (pnpm's own pin,
 * then the lockfile). GitHub's static lockfile reader does not see the second
 * one, so its dependency graph froze and Dependabot alerts never closed. The
 * submitted snapshot gives GitHub the packages that are actually installed.
 *
 * Usage: node scripts/dependency-snapshot.mjs > snapshot.json
 * (reads GITHUB_SHA, GITHUB_REF, GITHUB_RUN_ID, GITHUB_SERVER_URL and
 * GITHUB_REPOSITORY when set).
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** The manifest the snapshot speaks for; the same path GitHub reads statically. */
export const MANIFEST = "pnpm-lock.yaml";

/** A package URL (purl) for an npm package: `pkg:npm/%40scope/name@1.2.3`. */
export function npmPurl(name, version) {
  return `pkg:npm/${name.startsWith("@") ? `%40${name.slice(1)}` : name}@${version}`;
}

/** Registry versions only; workspace links (`link:`), files and git sources are not packages GitHub can match. */
function isRegistryVersion(version) {
  return typeof version === "string" && /^\d+\.\d+\.\d+/.test(version);
}

/**
 * Every installed npm package across the workspace, keyed by purl. A package
 * is `runtime` when any importer reaches it through `dependencies` (or
 * optional dependencies), otherwise `development`; `direct` when an importer
 * names it itself. Each entry lists the purls it depends on.
 */
export function collectPackages(importers) {
  const packages = new Map();
  const visit = (name, node, scope, direct) => {
    if (!node || !isRegistryVersion(node.version)) {
      /** A workspace package: walk into it, its own packages are still installed. */
      for (const [childName, child] of Object.entries(node?.dependencies ?? {})) visit(childName, child, scope, false);
      return;
    }
    const purl = npmPurl(name, node.version);
    const existing = packages.get(purl);
    const children = Object.entries(node.dependencies ?? {}).filter(([, child]) => isRegistryVersion(child?.version));
    if (existing) {
      if (scope === "runtime") existing.scope = "runtime";
      if (direct) existing.relationship = "direct";
      for (const [childName, child] of children) existing.dependencies.add(npmPurl(childName, child.version));
    } else {
      packages.set(purl, {
        package_url: purl,
        relationship: direct ? "direct" : "indirect",
        scope,
        dependencies: new Set(children.map(([childName, child]) => npmPurl(childName, child.version))),
      });
    }
    for (const [childName, child] of Object.entries(node.dependencies ?? {})) visit(childName, child, scope, false);
  };
  for (const importer of importers) {
    for (const group of ["dependencies", "optionalDependencies"]) {
      for (const [name, node] of Object.entries(importer[group] ?? {})) visit(name, node, "runtime", true);
    }
    for (const [name, node] of Object.entries(importer.devDependencies ?? {})) visit(name, node, "development", true);
  }
  return packages;
}

/** The snapshot body GitHub's dependency submission API takes. */
export function buildSnapshot(importers, meta) {
  const resolved = {};
  for (const [purl, entry] of collectPackages(importers)) {
    resolved[purl] = { ...entry, dependencies: [...entry.dependencies].sort() };
  }
  return {
    version: 0,
    sha: meta.sha,
    ref: meta.ref,
    job: { correlator: "dependency-submission_pnpm-lock", id: String(meta.runId) },
    detector: { name: "justflows-pnpm-ls", version: "1.0.0", url: meta.detectorUrl },
    scanned: meta.scanned,
    manifests: { [MANIFEST]: { name: MANIFEST, file: { source_location: MANIFEST }, resolved } },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const output = execFileSync("pnpm", ["ls", "-r", "--json", "--depth", "Infinity"], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  const env = process.env;
  const snapshot = buildSnapshot(JSON.parse(output), {
    sha: env.GITHUB_SHA ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    ref: env.GITHUB_REF ?? `refs/heads/${execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim()}`,
    runId: env.GITHUB_RUN_ID ?? "local",
    detectorUrl: `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY ?? "JustFlows/justflows-ce-development"}`,
    scanned: new Date().toISOString(),
  });
  process.stdout.write(JSON.stringify(snapshot));
}
