#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/**
 * Write `package-lock.json` for every bundled CSS provider that declares npm
 * dependencies. The build installs with `npm ci` from this lockfile, so the
 * code a provider runs is pinned by integrity hashes the package (and its
 * signature) carries, instead of whatever the registry serves that day.
 *
 *   node scripts/lock-css-providers.mjs [provider-dir …]
 *
 * Re-run after changing a provider's `dependencies`. The package.json written
 * here must match the one the build writes (`buildPackageJson` in
 * apps/server/src/lib/extensions/css-provider-install.ts).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const providersDir = path.join(root, "css-providers");
const wanted = process.argv.slice(2);
const dirs = (
  wanted.length
    ? wanted.map((d) => path.resolve(d))
    : fs.readdirSync(providersDir).map((d) => path.join(providersDir, d))
).filter((d) => fs.existsSync(path.join(d, "justflows.json")));

for (const dir of dirs) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "justflows.json"), "utf8"));
  const dependencies = manifest.dependencies ?? manifest.npmDependencies ?? {};
  const lockPath = path.join(dir, "package-lock.json");
  if (Object.keys(dependencies).length === 0) {
    fs.rmSync(lockPath, { force: true });
    console.log(`${path.basename(dir)}: no npm dependencies`);
    continue;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jf-css-lock-"));
  try {
    const packageJson = {
      name: "justflows-css-provider-build",
      private: true,
      version: "1.0.0",
      dependencies,
    };
    fs.writeFileSync(path.join(tmp, "package.json"), `${JSON.stringify(packageJson, null, 2)}\n`);
    execFileSync(
      "npm",
      [
        "install",
        "--package-lock-only",
        "--omit=dev",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--registry",
        "https://registry.npmjs.org/",
      ],
      { cwd: tmp, stdio: ["ignore", "ignore", "inherit"] },
    );
    fs.copyFileSync(path.join(tmp, "package-lock.json"), lockPath);
    const count =
      Object.keys(JSON.parse(fs.readFileSync(lockPath, "utf8")).packages ?? {}).length - 1;
    console.log(`${path.basename(dir)}: ${count} locked package(s)`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
