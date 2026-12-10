// SPDX-License-Identifier: MIT

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BLOCKED_LINK_LABELS } from "../../../src/lib/admin/justflows-news.js";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

/** Tracked files, or null outside a git checkout (such as an unpacked release). */
function trackedFiles(): string[] | null {
  try {
    return execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("\0")
      .filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * The operator platform's address stays out of the open-source tree: code that
 * needs to tell it apart asks the server (an install token, the installation
 * root) instead of comparing host names. Built from the label so this file
 * does not contain it either.
 */
describe("operator platform address", () => {
  const files = trackedFiles();

  it.skipIf(files === null)("appears in no tracked file", () => {
    const addresses = [...BLOCKED_LINK_LABELS].map((label) => `${label}.justflows.com`);
    const hits: string[] = [];
    for (const file of files!) {
      let text: string;
      try {
        text = readFileSync(`${repoRoot}${file}`, "utf8");
      } catch {
        continue;
      }
      if (addresses.some((address) => text.toLowerCase().includes(address))) hits.push(file);
    }
    expect(hits).toEqual([]);
  });
});
