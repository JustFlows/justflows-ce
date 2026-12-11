// SPDX-License-Identifier: MIT

import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import yauzl from "yauzl";
import { mimeTypeForPath } from "./media-urls.js";

/**
 * A `.zip` of a WordPress `wp-content/uploads` folder, read in place. The
 * importer takes files from it instead of downloading them, for when the old
 * site is offline or blocks downloads.
 *
 * Nothing is extracted to disk. The central directory is read once to build
 * an index; each file the import needs is then inflated into memory on its
 * own, capped at the upload size limit. yauzl refuses absolute paths and
 * `..`, and checks that each file's real size matches its declared size, so
 * an archive cannot claim a small file and inflate a huge one.
 */
export interface UploadsArchive {
  /** How many files it holds. */
  readonly files: number;
  /** Whether it holds this path below `uploads/`, such as `2024/01/photo.jpg`. */
  has(uploadPath: string): boolean;
  read(uploadPath: string): Promise<{ data: Buffer; mimeType: string }>;
  close(): void;
}

export class UploadsArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadsArchiveError";
  }
}

/** More entries than this is not an uploads folder anyone exports. */
export const MAX_ARCHIVE_ENTRIES = 500_000;

/**
 * Where an entry sits below the uploads folder: what follows the last
 * `uploads/` folder in its path, or the whole path when there is none (the
 * zip holds the folder's contents, such as `2024/01/photo.jpg`).
 */
export function archiveUploadPath(entryName: string): string | null {
  const name = entryName.replace(/\\/g, "/");
  if (name.endsWith("/")) return null;
  const parts = name.split("/");
  /** Finder's resource forks and dot files are not uploads. */
  if (parts[0] === "__MACOSX" || parts.some((part) => part.startsWith("."))) return null;
  const at = parts.lastIndexOf("uploads");
  const rest = at >= 0 ? parts.slice(at + 1) : parts;
  return rest.length ? rest.join("/") : null;
}

export async function openUploadsArchive(zipPath: string, options: { maxFileBytes: number }): Promise<UploadsArchive> {
  let zip: yauzl.ZipFile;
  try {
    zip = await yauzl.openPromise(zipPath, { lazyEntries: true, autoClose: false, decodeStrings: true, validateEntrySizes: true, strictFileNames: false });
  } catch (err) {
    throw new UploadsArchiveError(`The uploads file is not a readable .zip (${err instanceof Error ? err.message : String(err)})`);
  }
  if (zip.entryCount > MAX_ARCHIVE_ENTRIES) {
    zip.close();
    throw new UploadsArchiveError(`The uploads .zip holds more than ${MAX_ARCHIVE_ENTRIES.toLocaleString("en")} entries`);
  }

  const byPath = new Map<string, yauzl.Entry>();
  const byLowerPath = new Map<string, yauzl.Entry>();
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("entry", (entry: yauzl.Entry) => {
        const at = archiveUploadPath(entry.fileName);
        if (at) {
          if (!byPath.has(at)) byPath.set(at, entry);
          const lower = at.toLowerCase();
          if (!byLowerPath.has(lower)) byLowerPath.set(lower, entry);
        }
        zip.readEntry();
      });
      zip.once("end", () => resolve());
      zip.once("error", reject);
      zip.readEntry();
    });
  } catch (err) {
    zip.close();
    throw new UploadsArchiveError(`The uploads .zip could not be read (${err instanceof Error ? err.message : String(err)})`);
  }

  const find = (uploadPath: string) => byPath.get(uploadPath) ?? byLowerPath.get(uploadPath.toLowerCase());

  return {
    files: byPath.size,
    has: (uploadPath) => find(uploadPath) !== undefined,
    async read(uploadPath) {
      const entry = find(uploadPath);
      if (!entry) throw new UploadsArchiveError("Not in the uploads .zip");
      if (entry.isEncrypted()) throw new UploadsArchiveError("Encrypted in the uploads .zip");
      if (entry.uncompressedSize > options.maxFileBytes) {
        throw new UploadsArchiveError(`Larger than the upload limit (${Math.round(options.maxFileBytes / 1024 / 1024)} MB)`);
      }
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > options.maxFileBytes) {
          stream.destroy();
          throw new UploadsArchiveError(`Larger than the upload limit (${Math.round(options.maxFileBytes / 1024 / 1024)} MB)`);
        }
        chunks.push(chunk);
      }
      return { data: Buffer.concat(chunks, size), mimeType: mimeTypeForPath(uploadPath) ?? "application/octet-stream" };
    },
    close: () => zip.close(),
  };
}

/** Uploaded archives wait here while their import runs. */
export function importTempDir(): string {
  return path.join(tmpdir(), "justflows-import");
}

/** A file left behind by a process that stopped mid-import is removed after this long. */
const TEMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Create the temp folder, and remove archives a stopped process left there. */
export async function prepareImportTempDir(now = Date.now()): Promise<string> {
  const dir = importTempDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const file = path.join(dir, name);
    const info = await stat(file).catch(() => null);
    if (info && now - info.mtimeMs > TEMP_MAX_AGE_MS) await rm(file, { force: true, recursive: true }).catch(() => undefined);
  }
  return dir;
}

/** Largest uploads .zip the importer accepts: `JF_IMPORT_UPLOADS_MAX_MB`, 2 GB by default. */
export function maxUploadsArchiveBytes(): number {
  const raw = Number(process.env.JF_IMPORT_UPLOADS_MAX_MB);
  return (Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 2048) * 1024 * 1024;
}
