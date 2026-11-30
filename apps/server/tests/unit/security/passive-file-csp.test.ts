// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { isPassiveFileRequest } from "../../../src/middleware/security-headers.js";

describe("passive file requests", () => {
  it("covers stylesheets, images, fonts, media, maps, and page scripts", () => {
    for (const path of [
      "/css/site.css",
      "/uploads/site/photo.JPG",
      "/theme-assets/font.woff2",
      "/favicon.ico",
      "/uploads/site/clip.mp4",
      "/js/site-nav-abc123.js",
      "/js/site-nav-abc123.js.map",
    ]) {
      expect(isPassiveFileRequest(path), path).toBe(true);
    }
  });

  it("keeps the full policy for documents, SVG, and workers", () => {
    for (const path of ["/", "/about", "/page.html", "/uploads/site/logo.svg", "/sw.js", "/theme.js", "/js/nested/x.js", "/feed.xml"]) {
      expect(isPassiveFileRequest(path), path).toBe(false);
    }
  });
});
