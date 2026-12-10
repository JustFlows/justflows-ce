// SPDX-License-Identifier: MIT

import path from "node:path";
import express, { type RequestHandler } from "express";

/**
 * A file name Vite gave a content hash: `<name>-<8 hash chars>.<ext>`, such as
 * `index-BziujUuv.js` or `inter-latin-wght-normal-Dx4kXJAl.woff2`.
 */
const HASHED_ASSET = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;

/** True when `fileName` is a content-hashed build file whose bytes never change under its name. */
export function isHashedAdminAsset(fileName: string): boolean {
  return HASHED_ASSET.test(fileName);
}

/**
 * Serve the admin build's `assets` folder. A hashed file never changes under
 * its URL, so it is cached for a year without revalidation; a new build links
 * new names. Anything else is revalidated on every use. Before this every
 * file was `max-age=0`, so each admin page load on a phone asked again for
 * every script it had already downloaded.
 */
export function adminAssetsStatic(assetsDir: string): RequestHandler {
  return express.static(assetsDir, {
    setHeaders: (res, filePath) => {
      res.setHeader(
        "Cache-Control",
        isHashedAdminAsset(path.basename(filePath)) ? "public, max-age=31536000, immutable" : "no-cache",
      );
    },
  });
}
