// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GENERATED_ROOT_FILES, collectZipFiles, isExcluded, nodeModulesDirs, selectZipFiles } from "../zip-file-list.mjs";

const root = path.resolve(import.meta.dirname, "../..");

/**
 * The release zip once packed the whole checkout minus an exclude list, so a
 * local demo video, third-party plugin checkouts with their own .git folder,
 * and untracked integrations shipped in 1.3.0 builds (50 MB instead of ~14 MB).
 * The list now starts from git.
 */
const select = ({ tracked = [], ignored = [], missing = GENERATED_ROOT_FILES }) =>
  selectZipFiles({ tracked, ignored, exists: (file) => !missing.includes(file) }).filter(
    (entry) => !entry.endsWith("/"),
  );

test("ships tracked files and leaves out untracked local files", () => {
  const files = select({
    tracked: ["server.js", "package.json", "plugins/hello-world/package.json", "plugins/hello-world/src/index.ts"],
    ignored: [
      "integrations/openai-plugin/demo/Justflows-Review.mp4",
      "plugins/brayne-testimonials/.git/HEAD",
      "plugins/brayne-testimonials/dist/index.js",
      "plugins/messages/src/index.ts",
    ],
  });
  assert.deepEqual(files, [
    "package.json",
    "plugins/hello-world/package.json",
    "plugins/hello-world/src/index.ts",
    "server.js",
  ]);
});

test("ships build output beside tracked sources", () => {
  const files = select({
    tracked: ["apps/server/src/index.ts", "apps/server/admin-ui/index.html", "packages/sdk/package.json", "plugins/hello-world/package.json"],
    ignored: [
      "apps/server/dist/server.bundle.mjs",
      "apps/server/admin-ui/dist/assets/app.js",
      "packages/sdk/dist/index.js",
      "packages/sdk/dist/index.tsbuildinfo",
      "plugins/hello-world/dist/index.js",
      "public/js/site-nav.js",
      "public/vendor/katex/katex.min.css",
      "packages/sdk/node_modules/x/dist/index.js",
      ".turbo/cache/dist/a.js",
    ],
  });
  assert.deepEqual(files, [
    "apps/server/admin-ui/dist/assets/app.js",
    "apps/server/admin-ui/index.html",
    "apps/server/dist/server.bundle.mjs",
    "apps/server/src/index.ts",
    "packages/sdk/dist/index.js",
    "packages/sdk/package.json",
    "plugins/hello-world/dist/index.js",
    "plugins/hello-world/package.json",
    "public/js/site-nav.js",
    "public/vendor/katex/katex.min.css",
  ]);
});

test("ships the generated lockfile, SBOM, and core manifest when present", () => {
  assert.deepEqual(select({ tracked: ["server.js"], missing: [] }), [
    "core-integrity.json",
    "package-lock.json",
    "sbom.cdx.json",
    "server.js",
  ]);
  assert.deepEqual(
    select({ tracked: ["server.js"] }),
    ["server.js"],
  );
});

test("skips tracked files deleted from the checkout", () => {
  assert.deepEqual(
    select({ tracked: ["server.js", "gone.js"], missing: ["gone.js", ...GENERATED_ROOT_FILES] }),
    ["server.js"],
  );
});

test("lists parent folders before their files", () => {
  const entries = selectZipFiles({ tracked: ["a/b/c.txt"], ignored: [], exists: (file) => file === "a/b/c.txt" });
  assert.deepEqual(entries, ["a/", "a/b/", "a/b/c.txt"]);
});

test("leaves out tests, contributor files, secrets, and release tooling", () => {
  for (const file of [
    "apps/server/tests/unit/a.test.ts",
    "apps/server/vitest.config.ts",
    "packages/sdk/tsconfig.tests.json",
    ".github/workflows/ci.yml",
    ".agents/skills/x/SKILL.md",
    ".cursor/rules.md",
    "AGENTS.md",
    "SECURITY.md",
    "pnpm-lock.yaml",
    ".gitignore",
    ".node-version",
    "scripts/make-zip.sh",
    "scripts/zip-file-list.mjs",
    "scripts/sign-core-release.mjs",
    ".env",
    ".env.local",
    "apps/server/.env.test",
    "release.key",
    "data/site.sqlite",
    "plugins/x/.git/HEAD",
    "docs/.DS_Store",
  ]) {
    assert.equal(isExcluded(file), true, file);
  }
  for (const file of [
    ".env.example",
    ".env.production.example",
    "README.md",
    "LICENSE",
    "scripts/install-all.js",
    "apps/server/src/lib/tests-helper.ts",
    "docs/README.md",
  ]) {
    assert.equal(isExcluded(file), false, file);
  }
});

test("node_modules only beside tracked package manifests", () => {
  const dirs = nodeModulesDirs({
    tracked: ["package.json", "apps/server/package.json", "apps/server/tests/fixtures/pkg/package.json"],
    isDir: () => true,
  });
  assert.deepEqual(dirs, ["apps/server/node_modules", "node_modules"]);
});

test("reads tracked and ignored files from a real git checkout", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jf-zip-list-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (file, body = "x") => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  };
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
  git("init", "-q");
  write(".gitignore", "dist/\nplugins/*\n!plugins/hello-world\nintegrations/*\n");
  write("server.js");
  write("packages/sdk/package.json", "{}");
  write("plugins/hello-world/package.json", "{}");
  git("add", ".");
  write("packages/sdk/dist/index.js");
  write("plugins/stray/dist/index.js");
  write("plugins/stray/.git/HEAD");
  write("integrations/demo/video.mp4");
  write("new-untracked.js");
  const files = collectZipFiles(dir).filter((entry) => !entry.endsWith("/"));
  assert.deepEqual(files, [
    "packages/sdk/dist/index.js",
    "packages/sdk/package.json",
    "plugins/hello-world/package.json",
    "server.js",
  ]);
});

test("make-zip.sh packs from the generated list, not the whole checkout", () => {
  const script = fs.readFileSync(path.join(root, "scripts/make-zip.sh"), "utf8");
  assert.match(script, /zip-file-list\.mjs/);
  assert.match(script, /zip -q "\$OUT" -@/);
  assert.doesNotMatch(script, /zip -r "\$OUT" \./);
});
