// SPDX-License-Identifier: MIT
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertInPlaceCoreUpdatesAllowed,
  CORE_UPDATES_IMAGE_CODE,
  CoreUpdatesManagedByImageError,
  coreUpdateMode,
} from "../../../src/lib/updates/core-update-mode.js";
import {
  applyCoreUpdate,
  applyCoreUpdateFromRelease,
  startCoreUpdate,
} from "../../../src/lib/updates/core-updater.js";
import {
  isAutoUpdateKillSwitchOn,
  isCoreAutoUpdateAvailable,
} from "../../../src/lib/updates/core-auto-update.js";

/**
 * In a container the core comes from the image: an in-place update fails on
 * the overlay filesystem (EXDEV) and would be lost on the next recreate. With
 * JUSTFLOWS_CORE_UPDATES=image every in-place path refuses before it touches
 * a file or the network.
 */
describe("core update mode", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("reads JUSTFLOWS_CORE_UPDATES, defaulting to in-place updates", () => {
    expect(coreUpdateMode({})).toBe("app");
    expect(coreUpdateMode({ JUSTFLOWS_CORE_UPDATES: "image" })).toBe("image");
    expect(coreUpdateMode({ JUSTFLOWS_CORE_UPDATES: " Image " })).toBe("image");
    expect(coreUpdateMode({ JUSTFLOWS_CORE_UPDATES: "app" })).toBe("app");
    expect(coreUpdateMode({ JUSTFLOWS_CORE_UPDATES: "yes" })).toBe("app");
    expect(() => assertInPlaceCoreUpdatesAllowed({})).not.toThrow();
    expect(() => assertInPlaceCoreUpdatesAllowed({ JUSTFLOWS_CORE_UPDATES: "image" })).toThrow(
      CoreUpdatesManagedByImageError,
    );
  });

  it("turns off automatic core updates but leaves the extension kill switch alone", () => {
    vi.stubEnv("JUSTFLOWS_CORE_UPDATES", "image");
    vi.stubEnv("JUSTFLOWS_DISABLE_AUTO_UPDATE", "");
    expect(isCoreAutoUpdateAvailable()).toBe(false);
    /** Extension auto-updates read the kill switch; they still run in a container. */
    expect(isAutoUpdateKillSwitchOn()).toBe(false);
    vi.stubEnv("JUSTFLOWS_CORE_UPDATES", "");
    expect(isCoreAutoUpdateAvailable()).toBe(true);
  });

  describe("on an image-managed installation", () => {
    let root: string;
    beforeEach(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), "jf-image-mode-"));
      await fs.writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ name: "justflows", version: "1.0.0" }),
      );
      await fs.writeFile(path.join(root, "server.js"), "original");
      vi.stubEnv("JF_ROOT", root);
      vi.stubEnv("JUSTFLOWS_CORE_UPDATES", "image");
    });
    afterEach(async () => {
      await fs.rm(root, { recursive: true, force: true });
    });

    it("refuses the Update button and uploads before taking the update slot", async () => {
      await expect(
        startCoreUpdate({
          source: "upload",
          siteId: null,
          filename: "justflows.zip",
          buffer: Buffer.from("zip"),
        }),
      ).rejects.toMatchObject({
        code: CORE_UPDATES_IMAGE_CODE,
      });
      await expect(fs.readdir(path.join(root, ".updates"))).rejects.toThrow();
    });

    it("refuses a release before downloading it, and an archive before touching a file", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const fromRelease = await applyCoreUpdateFromRelease({
        availableVersion: "1.1.0",
        downloadUrl: "https://example.test/justflows.zip",
        sha256Url: null,
      });
      expect(fromRelease).toMatchObject({
        ok: false,
        currentVersion: "1.0.0",
        newVersion: "1.0.0",
        restartRequired: false,
      });
      expect(fromRelease.steps).toEqual([expect.objectContaining({ step: "mode", ok: false })]);
      expect(fetchSpy).not.toHaveBeenCalled();

      const direct = await applyCoreUpdate(Buffer.from("not a zip"), "justflows.zip");
      expect(direct.ok).toBe(false);
      expect(direct.steps[0]?.step).toBe("mode");
      expect(await fs.readFile(path.join(root, "server.js"), "utf8")).toBe("original");
      await expect(fs.readdir(path.join(root, ".updates"))).rejects.toThrow();
    });
  });
});
