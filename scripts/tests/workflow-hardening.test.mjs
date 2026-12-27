// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const dir = path.resolve(import.meta.dirname, "../../.github/workflows");
const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
const workflows = fs.readdirSync(dir).filter((name) => name.endsWith(".yml"));

test("every action in every workflow is pinned to a full commit SHA", () => {
  for (const name of workflows) {
    for (const [, ref] of read(name).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
      if (ref.startsWith("./")) continue;
      assert.match(ref, /@[0-9a-f]{40}$/, `${name}: ${ref}`);
    }
  }
});

test("ci.yml is read-only by default", () => {
  assert.match(read("ci.yml"), /^permissions:\n {2}contents: read$/m);
});

test("the main-branch check also requires the pull request to come from this repository", () => {
  assert.match(read("ci.yml"), /HEAD_REPO: \$\{\{ github\.event\.pull_request\.head\.repo\.full_name \}\}/);
  assert.match(read("ci.yml"), /"\$\{HEAD_REPO\}" != "\$\{GITHUB_REPOSITORY\}"/);
});

test("publishing runs in a protected environment and skips install scripts", () => {
  const publish = read("publish-packages.yml");
  assert.match(publish, /^ {4}environment: npm-publish$/m);
  assert.match(publish, /pnpm install --frozen-lockfile --ignore-scripts/);
});

test("CodeQL analyzes main and developers on push, so pull requests have a current base", () => {
  const ci = read("ci.yml");
  assert.match(ci, /^ {2}push:\n {4}branches: \[main, developers\]$/m);
  assert.match(ci, /^ {2}codeql:\n {4}if: >-\n {6}github\.event_name == 'push'/m);
});
