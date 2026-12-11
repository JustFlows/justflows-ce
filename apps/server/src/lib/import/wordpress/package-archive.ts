// SPDX-License-Identifier: MIT
import { open } from "node:fs/promises";
import type yauzl from "yauzl";
import { mimeTypeForPath } from "./media-urls.js";
import { MAX_SITE_JSON_BYTES, parseSiteExport, SiteExportError, type SiteExport } from "./site-export.js";
import { openZipIndex, UploadsArchiveError, uploadsView, type UploadsArchive } from "./uploads-archive.js";

/**
 * A `.zip` made by the Justflows Export WordPress plugin, read in place like
 * an uploads .zip: `export.xml` (the WXR export), `site.json`, and the files
 * they point at (`site/`, `fonts/`, `theme-assets/`, and optionally
 * `uploads/`). See docs/IMPORT-WORDPRESS.md#package-format.
 *
 * The files may sit at the root of the zip or in one folder, for a package
 * someone unpacked and zipped again.
 */
export interface WordPressPackage {
  /** The WXR export. */
  readonly xml: Buffer;
  readonly site: SiteExport;
  /** The package's `uploads/` folder, or null when it was built without it. */
  readonly uploads: UploadsArchive | null;
  /** Whether the package holds this path, such as `fonts/inter.woff2`. */
  has(path: string): boolean;
  read(path: string): Promise<{ data: Buffer; mimeType: string }>;
  close(): void;
}

export class WordPressPackageError extends UploadsArchiveError {
  constructor(message: string) {
    super(message);
    this.name = "WordPressPackageError";
  }
}

/** Largest `export.xml` in a package, the same as an `.xml` upload. */
export const MAX_PACKAGE_XML_BYTES = 50 * 1024 * 1024;

/** True when the file starts like a zip (a local file header, or an empty zip's end record). */
export async function looksLikeZip(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const head = Buffer.alloc(4);
    const { bytesRead } = await handle.read(head, 0, 4, 0);
    return bytesRead === 4 && head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5) && (head[3] === 4 || head[3] === 6);
  } finally {
    await handle.close();
  }
}

/** A zip entry's path with forward slashes, or null for folders and Finder or dot files. */
function cleanName(fileName: string): string | null {
  const name = fileName.replace(/\\/g, "/");
  if (name.endsWith("/")) return null;
  const parts = name.split("/");
  if (parts[0] === "__MACOSX" || parts.some((part) => part.startsWith(".") || part === "")) return null;
  return name;
}

export async function openWordPressPackage(zipPath: string, options: { maxFileBytes: number }): Promise<WordPressPackage> {
  const index = await openZipIndex(zipPath, "The package");
  try {
    const byName = new Map<string, yauzl.Entry>();
    for (const entry of index.entries) {
      const name = cleanName(entry.fileName);
      if (name && !byName.has(name)) byName.set(name, entry);
    }
    /** `site.json` at the root, or in the one folder that holds it next to `export.xml`. */
    let root = "";
    if (!byName.has("site.json")) {
      const nested = [...byName.keys()].filter((name) => /^[^/]+\/site\.json$/.test(name));
      const folder = nested.length === 1 ? nested[0]!.slice(0, -"site.json".length) : null;
      if (!folder) throw new WordPressPackageError("The .zip is not a Justflows Export package: it has no site.json");
      root = folder;
    }
    const siteEntry = byName.get(`${root}site.json`)!;
    const xmlEntry = byName.get(`${root}export.xml`);
    if (!xmlEntry) throw new WordPressPackageError("The package has no export.xml");

    let site: SiteExport;
    try {
      site = parseSiteExport(await index.read(siteEntry, MAX_SITE_JSON_BYTES));
    } catch (err) {
      if (err instanceof SiteExportError) throw new WordPressPackageError(err.message);
      throw err;
    }
    let xml: Buffer;
    try {
      xml = await index.read(xmlEntry, MAX_PACKAGE_XML_BYTES);
    } catch (err) {
      if (err instanceof UploadsArchiveError && /^Larger/.test(err.message)) throw new WordPressPackageError("export.xml in the package is larger than 50 MB");
      throw err;
    }

    /** Package-relative path → entry, and the `uploads/` folder keyed below it. */
    const files = new Map<string, yauzl.Entry>();
    const uploads: [string, yauzl.Entry][] = [];
    for (const [name, entry] of byName) {
      if (!name.startsWith(root)) continue;
      const rel = name.slice(root.length);
      files.set(rel, entry);
      if (rel.startsWith("uploads/") && rel.length > "uploads/".length) uploads.push([rel.slice("uploads/".length), entry]);
    }

    return {
      xml,
      site,
      uploads: uploads.length
        ? uploadsView(index, uploads, { maxFileBytes: options.maxFileBytes, what: "the package's uploads folder", close: () => undefined })
        : null,
      has: (path) => files.has(path),
      async read(path) {
        const entry = files.get(path);
        if (!entry) throw new WordPressPackageError("Not in the package");
        return { data: await index.read(entry, options.maxFileBytes), mimeType: mimeTypeForPath(path) ?? "application/octet-stream" };
      },
      close: () => index.close(),
    };
  } catch (err) {
    index.close();
    throw err;
  }
}
