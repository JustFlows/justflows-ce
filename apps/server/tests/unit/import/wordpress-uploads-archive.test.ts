// SPDX-License-Identifier: MIT
import { mkdtempSync, existsSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import {
  archiveUploadPath,
  importTempDir,
  maxUploadsArchiveBytes,
  openUploadsArchive,
  prepareImportTempDir,
  UploadsArchiveError,
} from "../../../src/lib/import/wordpress/uploads-archive.js";

const dir = mkdtempSync(path.join(tmpdir(), "jf-uploads-zip-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface ZipItem {
  name: string;
  data?: Buffer;
  /** Store the bytes deflated (the default) or as they are. */
  deflate?: boolean;
  /** Declare a different uncompressed size than the real one. */
  claimSize?: number;
}

/** A minimal zip writer: local headers, central directory, end record. */
function writeZip(name: string, items: ZipItem[]): string {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const data = item.data ?? Buffer.alloc(0);
    const deflate = item.deflate !== false && data.length > 0;
    const body = deflate ? deflateRawSync(data) : data;
    const fileName = Buffer.from(item.name);
    const size = item.claimSize ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, fileName, body);
    centrals.push(central, fileName);
    offset += local.length + fileName.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  const file = path.join(dir, name);
  writeFileSync(file, Buffer.concat([...locals, cd, end]));
  return file;
}

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4000, 7)]);

describe("archiveUploadPath", () => {
  it("finds the path below the uploads folder, wherever the zip starts", () => {
    expect(archiveUploadPath("wp-content/uploads/2024/01/a.jpg")).toBe("2024/01/a.jpg");
    expect(archiveUploadPath("uploads/2024/01/a.jpg")).toBe("2024/01/a.jpg");
    expect(archiveUploadPath("2024/01/a.jpg")).toBe("2024/01/a.jpg");
    expect(archiveUploadPath("backup\\wp-content\\uploads\\sites\\2\\2024\\01\\a.jpg")).toBe("sites/2/2024/01/a.jpg");
  });

  it("skips folders, Finder metadata and dot files", () => {
    expect(archiveUploadPath("uploads/2024/")).toBeNull();
    expect(archiveUploadPath("__MACOSX/uploads/2024/01/._a.jpg")).toBeNull();
    expect(archiveUploadPath("uploads/2024/01/.DS_Store")).toBeNull();
    expect(archiveUploadPath("uploads/")).toBeNull();
  });
});

describe("openUploadsArchive", () => {
  it("reads files by their uploads path, deflated or stored, in any letter case", async () => {
    const file = writeZip("site.zip", [
      { name: "wp-content/" },
      { name: "wp-content/uploads/2024/01/sunset.jpg", data: jpeg },
      { name: "wp-content/uploads/2024/01/Guide.PDF", data: Buffer.from("%PDF-1.4"), deflate: false },
      { name: "__MACOSX/wp-content/uploads/2024/01/._sunset.jpg", data: Buffer.from("junk") },
    ]);
    const archive = await openUploadsArchive(file, { maxFileBytes: 1024 * 1024 });
    try {
      expect(archive.files).toBe(2);
      expect(archive.has("2024/01/sunset.jpg")).toBe(true);
      expect(archive.has("2024/01/guide.pdf")).toBe(true);
      expect(archive.has("2024/01/other.jpg")).toBe(false);
      const image = await archive.read("2024/01/sunset.jpg");
      expect(image.mimeType).toBe("image/jpeg");
      expect(image.data.equals(jpeg)).toBe(true);
      const [a, b] = await Promise.all([archive.read("2024/01/guide.pdf"), archive.read("2024/01/sunset.jpg")]);
      expect(a.data.toString()).toBe("%PDF-1.4");
      expect(a.mimeType).toBe("application/pdf");
      expect(b.data.length).toBe(jpeg.length);
      await expect(archive.read("2024/01/other.jpg")).rejects.toThrow("Not in the uploads .zip");
    } finally {
      archive.close();
    }
  });

  it("refuses a file over the upload limit", async () => {
    const archive = await openUploadsArchive(writeZip("big.zip", [{ name: "2024/01/sunset.jpg", data: jpeg }]), { maxFileBytes: 1000 });
    await expect(archive.read("2024/01/sunset.jpg")).rejects.toThrow(/upload limit/);
    archive.close();
  });

  it("refuses an entry that inflates to more than it declares", async () => {
    const archive = await openUploadsArchive(writeZip("liar.zip", [{ name: "2024/01/sunset.jpg", data: jpeg, claimSize: 10 }]), { maxFileBytes: 1024 * 1024 });
    await expect(archive.read("2024/01/sunset.jpg")).rejects.toThrow();
    archive.close();
  });

  it("refuses a zip with an entry outside its folder", async () => {
    const file = writeZip("escape.zip", [{ name: "../../etc/passwd.jpg", data: jpeg }]);
    await expect(openUploadsArchive(file, { maxFileBytes: 1024 * 1024 })).rejects.toBeInstanceOf(UploadsArchiveError);
  });

  it("refuses a file that is not a zip", async () => {
    const file = path.join(dir, "not.zip");
    writeFileSync(file, "this is not a zip");
    await expect(openUploadsArchive(file, { maxFileBytes: 1024 })).rejects.toThrow(/not a readable \.zip/);
  });
});

describe("import temp folder", () => {
  it("removes archives left behind for more than a day", async () => {
    const folder = await prepareImportTempDir();
    expect(folder).toBe(importTempDir());
    const stale = path.join(folder, "stale-test.zip");
    const fresh = path.join(folder, "fresh-test.zip");
    writeFileSync(stale, "x");
    writeFileSync(fresh, "x");
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    utimesSync(stale, old, old);
    await prepareImportTempDir();
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    rmSync(fresh, { force: true });
  });

  it("caps the .zip size from JF_IMPORT_UPLOADS_MAX_MB, 2 GB by default", () => {
    const before = process.env.JF_IMPORT_UPLOADS_MAX_MB;
    delete process.env.JF_IMPORT_UPLOADS_MAX_MB;
    expect(maxUploadsArchiveBytes()).toBe(2048 * 1024 * 1024);
    process.env.JF_IMPORT_UPLOADS_MAX_MB = "300";
    expect(maxUploadsArchiveBytes()).toBe(300 * 1024 * 1024);
    if (before === undefined) delete process.env.JF_IMPORT_UPLOADS_MAX_MB;
    else process.env.JF_IMPORT_UPLOADS_MAX_MB = before;
  });
});
