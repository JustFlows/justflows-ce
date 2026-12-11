import { Router } from "express";
import { requireRole } from "../../middleware/auth.js";
import multer from "multer";
import { sendServerError } from "../../lib/http/send-error.js";
import rateLimit from "express-rate-limit";
import { admitPackageUpload, multipartLimits, PACKAGE_UPLOAD_BYTES, withMultipartErrors } from "../../lib/security/upload-admission.js";
import { parseWxr, WxrParseError } from "../../lib/import/wordpress/wxr-parse.js";
import { DEFAULT_IMPORT_OPTIONS, runWordPressImport, type WordPressImportOptions } from "../../lib/import/wordpress/importer.js";
import { createImportStore } from "../../lib/import/wordpress/store.js";
import {
  currentImportJob,
  deleteImportJob,
  getImportJob,
  requestImportJobCancel,
  runningImportJob,
  startImportJob,
  type ImportJob,
} from "../../lib/import/import-jobs.js";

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

/** Job status reads: the admin polls every two seconds while an import runs. */
const jobRequestLimit = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false });

/** A multipart flag: `true`, `1` or `on` is on, `false`, `0` or `off` is off, anything else is the default. */
function flag(raw: unknown, fallback: boolean): boolean {
  if (typeof raw !== "string") return fallback;
  if (/^(?:true|1|on)$/i.test(raw)) return true;
  if (/^(?:false|0|off)$/i.test(raw)) return false;
  return fallback;
}

/** A job as the admin reads it. */
function jobView(job: ImportJob) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    phase: job.phase,
    done: job.done,
    total: job.total,
    progress: job.progress,
    options: job.options ?? undefined,
    error: job.error ?? undefined,
    report: job.report ?? undefined,
    createdAt: new Date(job.createdAt).toISOString(),
    updatedAt: new Date(job.updatedAt).toISOString(),
  };
}

function param(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Import a WordPress WXR export. Multipart fields next to `file`:
 * `dryRun` (report only), `keepStatus` (publish what is published in
 * WordPress; off by default, so everything arrives as a draft),
 * `importMedia` (on by default) and `createRedirects` (off by default).
 *
 * A dry run answers with the report straight away. A real import runs as a
 * background job: the answer is `202 { jobId, job }`, and the job is read at
 * `GET /api/import/jobs/:id`. One import runs per site at a time.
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
    if (options.dryRun) {
      const report = await runWordPressImport(file.buffer, options, store, parsed);
      /** Kept for callers of the first importer, which only reported these counts. */
      const imported = { posts: report.created.posts, pages: report.created.pages, skipped: report.found.skipped + report.alreadyImported };
      res.json({ ok: true, imported, ...report });
      return;
    }

    const running = await runningImportJob(session.siteId);
    if (running) {
      res.status(409).json({ error: "An import is already running", jobId: running.id });
      return;
    }
    const xml = file.buffer;
    const jobId = await startImportJob({ siteId: session.siteId, kind: "wordpress", startedBy: session.userId ?? null, options }, (job) =>
      runWordPressImport(xml, options, store, parsed, { progress: job.progress, signal: job.signal }),
    );
    const job = await getImportJob(jobId, session.siteId);
    res.status(202).json({ ok: true, jobId, job: job ? jobView(job) : undefined });
  } catch (err) {
    sendServerError(res, "import", err);
  }
});

/** The site's running import, or its latest finished one; `{ job: null }` when there is none. */
router.get("/jobs/current", jobRequestLimit, requireRole("administrator"), async (req, res) => {
  try {
    const job = await currentImportJob(req.session!.siteId);
    res.json({ job: job ? jobView(job) : null });
  } catch (err) {
    sendServerError(res, "import", err);
  }
});

router.get("/jobs/:id", jobRequestLimit, requireRole("administrator"), async (req, res) => {
  try {
    const job = await getImportJob(param(req.params.id), req.session!.siteId);
    if (!job) {
      res.status(404).json({ error: "Import not found" });
      return;
    }
    res.json({ job: jobView(job) });
  } catch (err) {
    sendServerError(res, "import", err);
  }
});

/** Ask a running import to stop. What it created so far stays. */
router.post("/jobs/:id/cancel", jobRequestLimit, requireRole("administrator"), async (req, res) => {
  try {
    const cancelled = await requestImportJobCancel(param(req.params.id), req.session!.siteId);
    if (!cancelled) {
      res.status(409).json({ error: "This import is not running" });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    sendServerError(res, "import", err);
  }
});

/** Dismiss a finished import and its report. */
router.delete("/jobs/:id", jobRequestLimit, requireRole("administrator"), async (req, res) => {
  try {
    const deleted = await deleteImportJob(param(req.params.id), req.session!.siteId);
    if (!deleted) {
      res.status(409).json({ error: "This import is still running or no longer exists" });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    sendServerError(res, "import", err);
  }
});

export default router;
