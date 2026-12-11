// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminAssetsStatic, isHashedAdminAsset } from "../../../src/lib/admin/admin-assets.js";

describe("admin assets", () => {
  let dir = "";
  let base = "";
  let close: () => void = () => {};

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "jf-admin-assets-"));
    fs.writeFileSync(path.join(dir, "index-BziujUuv.js"), "export {};");
    fs.writeFileSync(path.join(dir, "inter-latin-wght-normal-Dx4kXJAl.woff2"), "font");
    fs.writeFileSync(path.join(dir, "notes.txt"), "plain");
    const app = express();
    app.use("/admin/assets", adminAssetsStatic(dir));
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });

  afterAll(() => {
    close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("recognises Vite's content-hashed file names", () => {
    expect(isHashedAdminAsset("index-BziujUuv.js")).toBe(true);
    expect(isHashedAdminAsset("react-vendor-DD5SZ4c6.js")).toBe(true);
    expect(isHashedAdminAsset("ContentTypesPage-DRcHa-qt.css")).toBe(true);
    expect(isHashedAdminAsset("index.js")).toBe(false);
    expect(isHashedAdminAsset("notes.txt")).toBe(false);
  });

  it("caches hashed scripts and fonts for a year without revalidating", async () => {
    for (const file of ["index-BziujUuv.js", "inter-latin-wght-normal-Dx4kXJAl.woff2"]) {
      const res = await fetch(`${base}/admin/assets/${file}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    }
  });

  it("revalidates a file without a hash", async () => {
    const res = await fetch(`${base}/admin/assets/notes.txt`);
    expect(res.headers.get("cache-control")).toBe("no-cache");
  });
});
