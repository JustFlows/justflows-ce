import { Router } from "express";
import { retainPackageArchive } from "../../lib/backup/package-archives.js";
import rateLimit from "express-rate-limit";
import fs from "node:fs";
import path from "node:path";
import { requireRole, requireSession } from "../../middleware/auth.js";
import { param } from "../../lib/http/params.js";
import {
  activateCssProvider,
  deleteCssProvider,
  getCssProvidersSiteId,
  insertCssProvider,
  listCssProviders,
} from "../../lib/extensions/css-providers-db.js";
import { resolveAssetFilePath } from "../../lib/extensions/css-providers-files.js";
import { revalidateOnUpdate } from "../../lib/cache/cache-revalidate.js";
import { assertPackageIsTrusted } from "../../lib/extensions/package-trust.js";
import { sendPackageInstallError } from "../../lib/extensions/package-install-error.js";
import { packagesInstalledDir } from "../../lib/extensions/packages-dir.js";
import { auditFromRequest } from "../../lib/security/audit-log.js";
import { recordInstalledPackageBaseline } from "../../lib/security/extension-integrity.js";
import multer from "multer";
import { sendInputOrServerError, sendServerError } from "../../lib/http/send-error.js";
import { getJustflowsVersion } from "../../lib/runtime/version.js";
import { admitPackageUpload, multipartLimits, PACKAGE_UPLOAD_BYTES, withMultipartErrors } from "../../lib/security/upload-admission.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: multipartLimits(PACKAGE_UPLOAD_BYTES) });
// Extension and import uploads unpack archives and touch the filesystem;
// counted per client before anything is buffered.
const packageUploadRequestLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});

router.get("/", requireSession, async (req, res) => {
  const session = req.session!;

  try {
    const siteId = await getCssProvidersSiteId();
    if (!siteId) {
      res.json({ providers: [] });
      return;
    }

    const providers = await listCssProviders(session.siteId);
    res.json({ providers });
  } catch (err) {
    sendServerError(res, "css-providers", err);
  }
});

router.post("/", packageUploadRequestLimit, requireRole("administrator"), admitPackageUpload("css-provider"), withMultipartErrors(upload.single("file")), async (req, res) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No file provided" });
      return;
    }
    if (!file.originalname.endsWith(".jfpkg") && !file.originalname.endsWith(".zip")) {
      res.status(400).json({ error: "Only .jfpkg files are accepted" });
      return;
    }

    const { PackageInstaller } = await import("@justflows/installer");
    const installer = new PackageInstaller();
    const packagesDir = packagesInstalledDir();

    // Every check runs inside the installer, while the package is still staged
    // — see the note on InstallOptions.verify. The scripts rule belongs here
    // too: a provider declaring scripts was rejected only after its files had
    // been written into the directory the public asset route reads from.
    const result = await installer.installFromBuffer(file.buffer, {
      packagesDir,
      justflowsVersion: getJustflowsVersion(),
      source: "upload",
      // Shared between sites: never replace files another site may be using.
      immutable: true,
      verify: (manifest, digest) => {
        if (manifest.type !== "css-provider") {
          throw new Error(
            "Uploaded package is not a CSS provider (manifest.type must be 'css-provider')",
          );
        }
        if (Array.isArray(manifest.scripts) && manifest.scripts.length > 0) {
          throw new Error("CSS provider packages may not declare scripts");
        }
        assertPackageIsTrusted(manifest as unknown as Record<string, unknown>, digest);
      },
    });
    await recordInstalledPackageBaseline({
      packageDir: result.installedPath,
      packageId: result.manifest.id,
      packageType: "css-provider",
      version: result.manifest.version,
      archiveDigest: result.digest,
    });
    await retainPackageArchive(file.buffer, {
      digest: result.digest,
      type: "css-provider",
      id: result.manifest.id,
      version: result.manifest.version,
      source: "upload",
    });

    const siteId = await getCssProvidersSiteId();
    if (!siteId) {
      res.status(503).json({ error: "No site found — complete install first" });
      return;
    }

    const provider = await insertCssProvider(siteId, {
      providerId: result.manifest.id,
      name: result.manifest.name,
      version: result.manifest.version,
      publisher: result.manifest.publisher,
      description: result.manifest.description,
      manifest: {
        ...result.manifest,
        installedPath: result.installedPath,
      },
      status: "installed",
    });

    auditFromRequest(req, "css_provider.installed", {
      target: result.manifest.id,
      detail: `version=${result.manifest.version}`,
    });
    res.json({ provider });
  } catch (err) {
    sendPackageInstallError(res, err);
  }
});

router.post("/:id/activate", requireRole("administrator"), async (req, res) => {
  const session = req.session!;
  const providerId = param(req.params.id);

  try {
    await activateCssProvider(session.siteId, providerId);
    auditFromRequest(req, "css_provider.activated", { target: providerId });
    await revalidateOnUpdate("cssProviders");
    res.json({ ok: true });
  } catch (err) {
    sendInputOrServerError(res, "css-providers", err);
  }
});

router.delete("/:id", requireRole("administrator"), async (req, res) => {
  const session = req.session!;
  const providerId = param(req.params.id);

  try {
    await deleteCssProvider(session.siteId, providerId);
    await revalidateOnUpdate("cssProviders");
    res.json({ ok: true });
  } catch (err) {
    sendInputOrServerError(res, "css-providers", err);
  }
});

/** Public static assets for the active CSS provider (not under /api). */
export const cssProviderAssetsRouter = Router();

// This handler reads and stats files off disk on every request. CodeQL's
// js/missing-rate-limiting only models express-rate-limit, so guard it
// explicitly even though it's read-only.
const cssProviderAssetsLimit = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests" },
});
cssProviderAssetsRouter.use(cssProviderAssetsLimit);

cssProviderAssetsRouter.get("/*file", async (req, res) => {
  try {
    const fileParam = req.params.file;
    const relativePath = Array.isArray(fileParam) ? fileParam.join("/") : String(fileParam ?? "");
    if (!relativePath) {
      res.status(400).send("Missing asset path");
      return;
    }

    const filePath = resolveAssetFilePath(relativePath);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).send("Asset not found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext !== ".css") {
      res.status(403).send("Only CSS assets may be served");
      return;
    }

    const types: Record<string, string> = {
      ".css": "text/css; charset=utf-8",
    };

    res.setHeader("Content-Type", types[ext] ?? "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=86400, immutable");
    res.sendFile(path.resolve(filePath));
  } catch (err) {
    console.error("[justflows] css provider asset failed:", err);
    res.status(500).type("text/plain").send("Internal server error");
  }
});

export default router;
