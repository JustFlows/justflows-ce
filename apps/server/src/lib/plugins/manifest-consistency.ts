// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";

/**
 * The fields of a plugin's code manifest that must equal its installed
 * `justflows.json`. Permissions are approved from the file at install or
 * update, so code that declares more (or another id or API namespace)
 * would run with access nobody approved.
 */
export function codeManifestMismatch(
  fileManifest: Record<string, unknown> | null,
  codeManifest: Record<string, unknown> | undefined,
): "id" | "apiNamespace" | "permissions" | null {
  if (!fileManifest || !codeManifest) return null;
  if (fileManifest.id !== codeManifest.id) return "id";
  if ((fileManifest.apiNamespace ?? null) !== (codeManifest.apiNamespace ?? null)) return "apiNamespace";
  const list = (value: unknown): string =>
    JSON.stringify([...new Set(Array.isArray(value) ? value.map(String) : [])].sort());
  if (list(fileManifest.permissions) !== list(codeManifest.permissions)) return "permissions";
  return null;
}

/** The plugin's `justflows.json` under `basePath`, or null when there is none to read. */
export function readFileManifest(basePath: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(basePath, "justflows.json"), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
