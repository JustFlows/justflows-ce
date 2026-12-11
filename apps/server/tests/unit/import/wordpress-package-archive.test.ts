// SPDX-License-Identifier: MIT
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { looksLikeZip, openWordPressPackage, WordPressPackageError } from "../../../src/lib/import/wordpress/package-archive.js";
import { UploadsArchiveError } from "../../../src/lib/import/wordpress/uploads-archive.js";
import { writeZip as writeZipIn, type ZipItem } from "./write-zip.js";

const dir = mkdtempSync(path.join(tmpdir(), "jf-package-zip-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const writeZip = (name: string, items: ZipItem[]) => writeZipIn(dir, name, items);

const siteJson = readFileSync(new URL("../../fixtures/wordpress/site-export/block-theme.site.json", import.meta.url));
const exportXml = readFileSync(new URL("../../fixtures/wordpress/site-export/block-theme.export.xml", import.meta.url));
const woff2 = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(100, 1)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(100, 2)]);

describe("openWordPressPackage", () => {
  it("reads export.xml and site.json, and serves the package's files and uploads folder", async () => {
    const file = writeZip("package.zip", [
      { name: "export.xml", data: exportXml },
      { name: "site.json", data: siteJson },
      { name: "site/logo.webp", data: webp },
      { name: "fonts/Manrope-VariableFont_wght.woff2", data: woff2 },
      { name: "uploads/2026/12/photo.webp", data: webp },
      { name: "__MACOSX/._site.json", data: Buffer.from("x") },
    ]);
    expect(await looksLikeZip(file)).toBe(true);
    const pkg = await openWordPressPackage(file, { maxFileBytes: 1024 * 1024 });
    try {
      expect(pkg.xml.equals(exportXml)).toBe(true);
      expect(pkg.site.site.title).toBe("Acme Studio");
      expect(pkg.has("site/logo.webp")).toBe(true);
      expect(pkg.has("site/missing.png")).toBe(false);
      expect(await pkg.read("fonts/Manrope-VariableFont_wght.woff2")).toEqual({ data: woff2, mimeType: "font/woff2" });
      expect(pkg.uploads?.files).toBe(1);
      expect(pkg.uploads?.has("2026/12/photo.webp")).toBe(true);
      expect((await pkg.uploads!.read("2026/12/photo.webp")).mimeType).toBe("image/webp");
      await expect(pkg.read("site/missing.png")).rejects.toThrow("Not in the package");
    } finally {
      pkg.close();
    }
  });

  it("finds the files in one folder, for a package unpacked and zipped again", async () => {
    const file = writeZip("nested.zip", [
      { name: "justflows-export/export.xml", data: exportXml },
      { name: "justflows-export/site.json", data: siteJson },
      { name: "justflows-export/site/logo.webp", data: webp },
    ]);
    const pkg = await openWordPressPackage(file, { maxFileBytes: 1024 * 1024 });
    expect(pkg.has("site/logo.webp")).toBe(true);
    expect(pkg.uploads).toBeNull();
    pkg.close();
  });

  it("refuses a .zip that is not a package, or whose site.json is from a newer version", async () => {
    const uploadsOnly = writeZip("uploads.zip", [{ name: "uploads/2024/01/a.jpg", data: webp }]);
    await expect(openWordPressPackage(uploadsOnly, { maxFileBytes: 1024 })).rejects.toThrow(/has no site\.json/);
    const noXml = writeZip("no-xml.zip", [{ name: "site.json", data: siteJson }]);
    await expect(openWordPressPackage(noXml, { maxFileBytes: 1024 })).rejects.toThrow(/has no export\.xml/);
    const newer = writeZip("newer.zip", [
      { name: "export.xml", data: exportXml },
      { name: "site.json", data: Buffer.from(JSON.stringify({ format: "justflows-wordpress-export", version: 9 })) },
    ]);
    await expect(openWordPressPackage(newer, { maxFileBytes: 1024 })).rejects.toBeInstanceOf(WordPressPackageError);
  });

  it("refuses a file that is not a zip, and a file larger than the upload limit", async () => {
    const notZip = path.join(dir, "not.zip");
    writeFileSync(notZip, "<?xml version='1.0'?>");
    expect(await looksLikeZip(notZip)).toBe(false);
    await expect(openWordPressPackage(notZip, { maxFileBytes: 1024 })).rejects.toBeInstanceOf(UploadsArchiveError);
    const file = writeZip("big.zip", [
      { name: "export.xml", data: exportXml },
      { name: "site.json", data: siteJson },
      { name: "theme-assets/x/big.webp", data: Buffer.alloc(4096, 3) },
    ]);
    const pkg = await openWordPressPackage(file, { maxFileBytes: 1024 });
    await expect(pkg.read("theme-assets/x/big.webp")).rejects.toThrow(/Larger than the upload limit/);
    pkg.close();
  });
});
