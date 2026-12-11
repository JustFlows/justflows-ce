// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  absoluteUploadUrl,
  findUploadUrls,
  mediaFilenameForKey,
  mimeTypeForPath,
  rewriteUploadUrls,
  uploadKey,
  uploadPath,
} from "../../../src/lib/import/wordpress/media-urls.js";

describe("uploadKey", () => {
  it("gives every size of one upload the same key", () => {
    const urls = [
      "https://old.example.com/wp-content/uploads/2024/01/sunset.jpg",
      "https://old.example.com/wp-content/uploads/2024/01/sunset-1024x683.jpg",
      "http://old.example.com/wp-content/uploads/2024/01/sunset-300x200.jpg?ver=2",
      "//cdn.example.net/wp-content/uploads/2024/01/sunset-scaled.jpg",
      "/wp-content/uploads/2024/01/sunset-150x150.jpg#top",
    ];
    expect(new Set(urls.map(uploadKey))).toEqual(new Set(["2024/01/sunset.jpg"]));
  });

  it("decodes the path and refuses non-upload or unsafe URLs", () => {
    expect(uploadKey("https://x.test/wp-content/uploads/2024/01/caf%C3%A9.png")).toBe("2024/01/café.png");
    expect(uploadKey("https://x.test/images/photo.jpg")).toBeNull();
    expect(uploadKey("https://x.test/wp-content/uploads/../../wp-config.php")).toBeNull();
    expect(uploadKey("https://x.test/wp-content/uploads/folder/")).toBeNull();
  });
});

describe("rewriteUploadUrls", () => {
  const byKey = new Map([["2024/01/sunset.jpg", "/uploads/site/2024-01-sunset.jpg"]]);

  it("rewrites src, href and every srcset entry, and leaves unknown files alone", () => {
    const html =
      '<a href="https://old.example.com/wp-content/uploads/2024/01/sunset.jpg"><img src="https://old.example.com/wp-content/uploads/2024/01/sunset-1024x683.jpg" srcset="https://old.example.com/wp-content/uploads/2024/01/sunset-1024x683.jpg 1024w, https://old.example.com/wp-content/uploads/2024/01/sunset-300x200.jpg 300w"></a><img src="https://old.example.com/wp-content/uploads/other.png">';
    const out = rewriteUploadUrls(html, byKey);
    expect(findUploadUrls(out)).toEqual(["https://old.example.com/wp-content/uploads/other.png"]);
    expect(out.match(/\/uploads\/site\/2024-01-sunset\.jpg/g)).toHaveLength(4);
    expect(out).toContain("1024w, /uploads/site/2024-01-sunset.jpg 300w");
  });

  it("finds each distinct upload URL once", () => {
    expect(findUploadUrls('<img src="/wp-content/uploads/a.jpg"><img src="/wp-content/uploads/a.jpg"> url(/wp-content/uploads/b.png)')).toEqual([
      "/wp-content/uploads/a.jpg",
      "/wp-content/uploads/b.png",
    ]);
  });
});

describe("media file names and absolute URLs", () => {
  it("folds the year and month folders into the file name", () => {
    expect(mediaFilenameForKey("2024/01/sunset.jpg")).toBe("2024-01-sunset.jpg");
    expect(mediaFilenameForKey("weird name (1).png")).toBe("weird-name-1-.png");
  });

  it("resolves relative and protocol-relative URLs against the site address", () => {
    expect(absoluteUploadUrl("/wp-content/uploads/a.jpg", "https://old.example.com")).toBe("https://old.example.com/wp-content/uploads/a.jpg");
    expect(absoluteUploadUrl("//cdn.example.net/wp-content/uploads/a.jpg", "http://old.example.com")).toBe("http://cdn.example.net/wp-content/uploads/a.jpg");
    expect(absoluteUploadUrl("javascript:alert(1)", "https://old.example.com")).toBeNull();
  });
});

describe("uploadPath", () => {
  it("keeps the size suffix that uploadKey drops", () => {
    expect(uploadPath("https://old.example.com/wp-content/uploads/2024/01/sunset-300x200.jpg?ver=2")).toBe("2024/01/sunset-300x200.jpg");
    expect(uploadPath("/wp-content/uploads/2024/01/caf%C3%A9.jpg")).toBe("2024/01/café.jpg");
    expect(uploadPath("https://old.example.com/wp-content/themes/x/a.jpg")).toBeNull();
    expect(uploadPath("https://old.example.com/wp-content/uploads/../wp-config.php")).toBeNull();
  });
});

describe("mimeTypeForPath", () => {
  it("knows common media extensions only", () => {
    expect(mimeTypeForPath("2024/01/Photo.JPG")).toBe("image/jpeg");
    expect(mimeTypeForPath("guide.pdf")).toBe("application/pdf");
    expect(mimeTypeForPath("notes.txt")).toBeUndefined();
  });
});
