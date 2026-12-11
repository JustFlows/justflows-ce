import { Router } from "express";
import { requireRole } from "../../middleware/auth.js";
import multer from "multer";
import { sendServerError } from "../../lib/http/send-error.js";
import rateLimit from "express-rate-limit";
import { admitPackageUpload, multipartLimits, PACKAGE_UPLOAD_BYTES, withMultipartErrors } from "../../lib/security/upload-admission.js";
import { parseWxr, WxrParseError } from "../../lib/import/wordpress/wxr-parse.js";
import { DEFAULT_IMPORT_OPTIONS, runWordPressImport, type WordPressImportOptions } from "../../lib/import/wordpress/importer.js";
import { createImportStore } from "../../lib/import/wordpress/store.js";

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

/** A multipart flag: `true`, `1` or `on` is on, `false`, `0` or `off` is off, anything else is the default. */
function flag(raw: unknown, fallback: boolean): boolean {
  if (typeof raw !== "string") return fallback;
  if (/^(?:true|1|on)$/i.test(raw)) return true;
  if (/^(?:false|0|off)$/i.test(raw)) return false;
  return fallback;
}

/**
 * Import a WordPress WXR export. Multipart fields next to `file`:
 * `dryRun` (report only), `keepStatus` (publish what is published in
 * WordPress; off by default, so everything arrives as a draft),
 * `importMedia` (on by default) and `createRedirects` (off by default).
 */
router.post("/wordpress", packageUploadRequestLimit, requireRole("administrator"), admitPackageUpload("import"), withMultipartErrors(upload.single("file")), async (req, res) => {
  const session = req.session!;

  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No file provided" });
      return;
    }
    if (!file.originalname.toLowerCase().endsWith(".xml")) {
      res.status(400).json({ error: "Please upload a WordPress .xml export file" });
      return;
    }

    let parsed;
    try {
      parsed = parseWxr(file.buffer);
    } catch (err) {
      if (err instanceof WxrParseError) {
        res.status(422).json({ error: err.message });
        return;
      }
      throw err;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const options: WordPressImportOptions = {
      dryRun: flag(body["dryRun"], DEFAULT_IMPORT_OPTIONS.dryRun),
      keepStatus: flag(body["keepStatus"], DEFAULT_IMPORT_OPTIONS.keepStatus),
      importMedia: flag(body["importMedia"], DEFAULT_IMPORT_OPTIONS.importMedia),
      createRedirects: flag(body["createRedirects"], DEFAULT_IMPORT_OPTIONS.createRedirects),
    };
    const store = createImportStore({ siteId: session.siteId, userId: session.userId, role: session.role });
    const report = await runWordPressImport(file.buffer, options, store, parsed);

    /** Kept for callers of the first importer, which only reported these counts. */
    const imported = { posts: report.created.posts, pages: report.created.pages, skipped: report.found.skipped + report.alreadyImported };
    res.json({ ok: true, imported, ...report });
  } catch (err) {
    sendServerError(res, "import", err);
  }
});

export default router;
