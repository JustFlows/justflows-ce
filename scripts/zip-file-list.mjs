#!/usr/bin/env node
// SPDX-License-Identifier: MIT
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The file list for the release zip, built by make-zip.sh.
 *
 * The zip holds the files git tracks plus the build output a release needs.
 * Anything else in the checkout stays out, so local leftovers (videos,
 * third-party plugin checkouts and their own .git folders, untracked
 * integrations) cannot end up in a release.
 *
 * Usage:
 *   node scripts/zip-file-list.mjs [--prefix <dir>/]   print the zip file list
 *   node scripts/zip-file-list.mjs --node-modules      print node_modules folders
 */

/** Generated at the repository root by make-zip.sh just before packing. */
export const GENERATED_ROOT_FILES = ["package-lock.json", "sbom.cdx.json", "core-integrity.json"];

/** Folder names that never ship, at any depth. */
const EXCLUDED_SEGMENTS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".vite",
  ".turbo",
  "build",
  "out",
  "tests",
  ".cache",
  ".pnpm-store",
]);

/** Top-level folders that never ship: runtime data, tooling, and CI. */
const EXCLUDED_TOP_DIRS = new Set([
  "coverage",
  ".nyc_output",
  "test-results",
  "playwright-report",
  "uploads",
  "static-export",
  "static-export-sites",
  "storage",
  "packages-installed",
  "css-providers-installed",
  ".updates",
  ".hosting-backup",
  ".agents",
  ".cursor",
  ".github",
  ".vercel",
  ".netlify",
  ".yarn",
  "node_modules.pnpm-hidden",
  "install-token",
  "tmp",
  ".idea",
  ".vscode",
]);

/** Root files for contributors and release tooling, not for a server. */
const EXCLUDED_ROOT_FILES = new Set([
  "data/installed.json",
  ".htaccess",
  ".pnp",
  ".node-version",
  "pnpm-lock.yaml",
  ".gitignore",
  ".eslintrc.js",
  ".prettierrc",
  "vitest.config.mts",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "CODE_OF_CONDUCT.md",
  "SECURITY.md",
  "scripts/make-zip.sh",
  "scripts/zip-file-list.mjs",
  "scripts/generate-sbom.mjs",
  "scripts/verify-sbom.mjs",
  "scripts/sign-core-release.mjs",
  "scripts/check-sdk-api.mjs",
  "scripts/sign-advisories.mjs",
  "scripts/scan-secrets.mjs",
  "scripts/restore-hosting.js",
]);

/** Redacted env templates that operators need. Every other .env file stays out. */
const ENV_TEMPLATES = new Set([".env.example", ".env.production.example"]);

/** File names that never ship, at any depth: secrets, databases, logs, editor files. */
const EXCLUDED_NAME_PATTERNS = [
  /^\.DS_Store$/,
  /^Thumbs\.db$/,
  /^tsconfig\.tests\.json$/,
  /^vitest\.config\./,
  /^\.pnp\./,
  /\.(log|swp|swo|tsbuildinfo|zip|pem|key|crt|p12|pfx)$/,
  /\.(db|sqlite|sqlite3)(-journal)?$/,
];

/** Whether a repository-relative path is left out of the release. */
export function isExcluded(file) {
  const parts = file.split("/");
  const name = parts[parts.length - 1];
  if (parts.length > 1 && EXCLUDED_TOP_DIRS.has(parts[0])) return true;
  if (parts.slice(0, -1).some((part) => EXCLUDED_SEGMENTS.has(part))) return true;
  if (EXCLUDED_ROOT_FILES.has(file)) return true;
  if ((name === ".env" || name.startsWith(".env.")) && !ENV_TEMPLATES.has(name)) return true;
  return EXCLUDED_NAME_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * Whether an ignored file is release build output: a file under a `dist/`
 * folder whose parent folder git tracks (so a stray plugin checkout's dist
 * stays out), the compiled site scripts in public/js, or the vendored
 * public/vendor assets.
 */
export function isBuildOutput(file, trackedDirs) {
  if (file.startsWith("public/js/") || file.startsWith("public/vendor/")) return true;
  const parts = file.split("/");
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] !== "dist") continue;
    const parent = parts.slice(0, i).join("/");
    if (trackedDirs.has(parent)) return true;
  }
  return false;
}

/** Every folder that contains a tracked file, at any depth ("" is the root). */
export function trackedDirectories(tracked) {
  const dirs = new Set([""]);
  for (const file of tracked) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  return dirs;
}

/**
 * The release files, sorted, with their parent folders listed before them so
 * the archive keeps folder entries.
 *
 * @param {object} input
 * @param {string[]} input.tracked Files git tracks (`git ls-files`).
 * @param {string[]} input.ignored Ignored files in the checkout.
 * @param {(file: string) => boolean} input.exists Whether a path is a file on disk.
 */
export function selectZipFiles({ tracked, ignored, exists }) {
  const trackedDirs = trackedDirectories(tracked);
  const files = new Set();
  for (const file of tracked) {
    if (exists(file) && !isExcluded(file)) files.add(file);
  }
  for (const file of ignored) {
    if (isBuildOutput(file, trackedDirs) && exists(file) && !isExcluded(file)) files.add(file);
  }
  for (const file of GENERATED_ROOT_FILES) {
    if (exists(file)) files.add(file);
  }
  const entries = new Set();
  for (const file of [...files].sort()) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) entries.add(`${parts.slice(0, i).join("/")}/`);
    entries.add(file);
  }
  return [...entries];
}

/**
 * node_modules folders for INCLUDE_NODE_MODULES=1: the root one and those
 * beside a tracked package.json. A stray checkout's node_modules stays out.
 */
export function nodeModulesDirs({ tracked, isDir }) {
  const candidates = [""];
  for (const file of tracked) {
    if (file.endsWith("/package.json")) candidates.push(file.slice(0, -"/package.json".length));
  }
  return [...new Set(candidates)]
    .map((dir) => (dir ? `${dir}/node_modules` : "node_modules"))
    .filter((dir) => !isExcluded(dir.replace(/node_modules$/, "package.json")) && isDir(dir))
    .sort();
}

/** Run git in the repository and split its NUL-separated output. */
function gitFiles(root, args) {
  const out = execFileSync("git", ["-C", root, "ls-files", "-z", ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  return out.split("\0").filter(Boolean);
}

/** Collect the zip list for a checkout on disk. */
export function collectZipFiles(root) {
  const tracked = gitFiles(root, ["--cached"]);
  const ignored = gitFiles(root, ["--others", "--ignored", "--exclude-standard"]);
  const exists = (file) => {
    try {
      return fs.statSync(path.join(root, file)).isFile();
    } catch {
      return false;
    }
  };
  return selectZipFiles({ tracked, ignored, exists });
}

/** Untracked files git does not ignore: new work that is not in the zip. */
export function untrackedFiles(root) {
  return gitFiles(root, ["--others", "--exclude-standard"]).filter(
    (file) => !GENERATED_ROOT_FILES.includes(file),
  );
}

function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (argv.includes("--node-modules")) {
    const tracked = gitFiles(root, ["--cached"]);
    const isDir = (dir) => fs.existsSync(path.join(root, dir));
    for (const dir of nodeModulesDirs({ tracked, isDir })) process.stdout.write(`${dir}\n`);
    return;
  }
  const at = argv.indexOf("--prefix");
  const prefix = at === -1 ? "" : argv[at + 1] ?? "";
  const untracked = untrackedFiles(root);
  if (untracked.length) {
    process.stderr.write(
      `    (left out ${untracked.length} untracked file(s) git does not know; commit or add them to ship them)\n`,
    );
    for (const file of untracked.slice(0, 20)) process.stderr.write(`      ${file}\n`);
    if (untracked.length > 20) process.stderr.write(`      …\n`);
  }
  for (const entry of collectZipFiles(root)) process.stdout.write(`${prefix}${entry}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
