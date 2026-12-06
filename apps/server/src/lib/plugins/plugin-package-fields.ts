// SPDX-License-Identifier: MIT

import fs from "node:fs";
import { PackageManifestSchema } from "@justflows/installer";
import { resolvePathUnderBase } from "../security/safe-path.js";

/**
 * Manifest fields the installer dropped before it named them in its schema:
 * packages installed then have none of them in their stored row, though their
 * `justflows.json` declares them.
 */
const PACKAGE_FIELDS = ["adminSection", "workspacePanels", "dashboardPanels", "setupSteps", "adminActions"] as const;

/**
 * Fields read back per install folder. A folder holds one package version and
 * never changes, so an entry stays valid for the life of the process.
 */
const fromDisk = new Map<string, Record<string, unknown> | null>();

function readPackageFields(installedPath: string): Record<string, unknown> | null {
  const cached = fromDisk.get(installedPath);
  if (cached !== undefined) return cached;
  let fields: Record<string, unknown> | null = null;
  try {
    const file = resolvePathUnderBase(installedPath, "justflows.json");
    if (file && fs.existsSync(file)) {
      /** The same validation and path resolution the installer applies today. */
      const parsed = PackageManifestSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")) as unknown);
      if (parsed.success) {
        const picked: Record<string, unknown> = {};
        for (const key of PACKAGE_FIELDS) {
          if (parsed.data[key] !== undefined) picked[key] = parsed.data[key];
        }
        if (Object.keys(picked).length > 0) fields = picked;
      }
    }
  } catch {
    fields = null;
  }
  fromDisk.set(installedPath, fields);
  return fields;
}

/**
 * A stored manifest with the card, setup step and search action fields its
 * installed package declares. A row installed before the installer kept them
 * gets them from the package's own `justflows.json`; a row that has any of
 * them, or no installed package, is returned as it is.
 */
export function withPackageFields(manifest: Record<string, unknown>): Record<string, unknown> {
  const installedPath = manifest.installedPath;
  if (typeof installedPath !== "string" || installedPath.length === 0) return manifest;
  if (PACKAGE_FIELDS.some((key) => manifest[key] !== undefined)) return manifest;
  const fields = readPackageFields(installedPath);
  return fields ? { ...manifest, ...fields } : manifest;
}

/** Forget what was read from disk. Tests only. */
export function clearPackageFieldsCache(): void {
  fromDisk.clear();
}
