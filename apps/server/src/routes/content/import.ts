import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { Router } from "express";
import { requireRole } from "../../middleware/auth.js";
import multer from "multer";
import { sendServerError } from "../../lib/http/send-error.js";
import rateLimit from "express-rate-limit";
import { admitUpload, multipartLimits, PACKAGE_UPLOAD_BYTES, withMultipartErrors } from "../../lib/security/upload-admission.js";
import { parseWxr, WxrParseError } from "../../lib/import/wordpress/wxr-parse.js";
import { DEFAULT_IMPORT_OPTIONS, runWordPressImport, type WordPressImportOptions } from "../../lib/import/wordpress/importer.js";
import { createImportStore } from "../../lib/import/wordpress/store.js";
import { siteFeatureEnabled } from "../../lib/tenancy/site-features.js";
import {
  maxUploadsArchiveBytes,
  openUploadsArchive,
  prepareImportTempDir,
  UploadsArchiveError,
  type UploadsArchive,
} from "../../lib/import/wordpress/uploads-archive.js";
import { maxUploadBytes } from "../../lib/media/media-quota.js";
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
/**
 * The export (`file`) and, optionally, the uploads folder as a .zip
 * (`uploads`) are written to a private temp folder rather than kept in
 * memory: the .zip can be gigabytes, and it has to stay until the background
 * import is done. Multer removes a file whose upload failed; a request cut off
 * mid-stream can leave one behind, which the next import's sweep removes
 * after a day.
 */
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => {
      prepareImportTempDir().then((dir) => done(null, dir), (err: Error) => done(err, ""));
    },
    filename: (_req, file, done) => done(null, `${randomUUID()}${file.fieldname === "uploads" ? ".zip" : ".xml"}`),
  }),
  limits: multipartLimits(Math.max(PACKAGE_UPLOAD_BYTES, maxUploadsArchiveBytes()), 2),
});
const admitImportUpload = admitUpload({ name: "import", maxBytes: PACKAGE_UPLOAD_BYTES + maxUploadsArchiveBytes(), perSite: 1, global: 4 });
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
 * `importMedia` (on by default), `createRedirects` (off by default) and
 * `homePage` (the WordPress post id of the page to make the home page).
 * `uploads` may hold the old site's `wp-content/uploads` folder as a .zip:
 * media then comes from it instead of being downloaded.
 *
 * A dry run answers with the report straight away. A real import runs as a
 * background job: the answer is `202 { jobId, job }`, and the job is read at
 * `GET /api/import/jobs/:id`. One import runs per site at a time.
 */
router.post(
  "/wordpress",
  packageUploadRequestLimit,
  requireRole("administrator"),
  admitImportUpload,
  withMultipartErrors(upload.fields([{ name: "file", maxCount: 1 }, { name: "uploads", maxCount: 1 }])),
  async (req, res) => {
    const session = req.session!;
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;
    const file = files["file"]?.[0];
    const zip = files["uploads"]?.[0];
    /** Temp files to remove when this request ends; the .zip is handed to the job instead. */
    const leftovers = [file?.path, zip?.path].filter((item): item is string => !!item);
    let archive: UploadsArchive | null = null;

    try {
      if (!file) {
        res.status(400).json({ error: "No file provided" });
        return;
      }
      if (!file.originalname.toLowerCase().endsWith(".xml")) {
        res.status(400).json({ error: "Please upload a WordPress .xml export file" });
        return;
      }
      if (file.size > PACKAGE_UPLOAD_BYTES) {
        res.status(413).json({ error: `File is too large (limit ${Math.round(PACKAGE_UPLOAD_BYTES / 1024 / 1024)} MB).` });
        return;
      }
      if (zip && !zip.originalname.toLowerCase().endsWith(".zip")) {
        res.status(400).json({ error: "Please upload the uploads folder as a .zip file" });
        return;
      }

      const xml = await readFile(file.path);
      let parsed;
      try {
        parsed = parseWxr(xml);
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
      /** A plan without Redirects would store rules the site never serves. */
      if (options.createRedirects && !(await siteFeatureEnabled("feature.redirects", session.siteId))) options.createRedirects = false;
      /** Menus are part of Design; a plan without it gets none. */
      if (!(await siteFeatureEnabled("feature.design", session.siteId))) options.importMenus = false;
      /** A WordPress post id from the preview's `homeCandidates`; anything else keeps the home page. */
      const homePage = param(body["homePage"]).trim();
      if (/^\d{1,20}$/.test(homePage)) options.homePage = homePage;
      if (zip && options.importMedia) {
        try {
          archive = await openUploadsArchive(zip.path, { maxFileBytes: maxUploadBytes() });
        } catch (err) {
          if (err instanceof UploadsArchiveError) {
            res.status(422).json({ error: err.message });
            return;
          }
          throw err;
        }
      }
      const store = createImportStore({ siteId: session.siteId, userId: session.userId, role: session.role });
      if (options.dryRun) {
        const report = await runWordPressImport(xml, options, store, parsed, archive ? { uploads: archive } : {});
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
      const uploads = archive ?? undefined;
      const zipPath = archive ? zip!.path : null;
      const jobId = await startImportJob(
        { siteId: session.siteId, kind: "wordpress", startedBy: session.userId ?? null, options: { ...options, uploadsArchive: !!uploads } },
        async (job) => {
          try {
            return await runWordPressImport(xml, options, store, parsed, { progress: job.progress, signal: job.signal, uploads });
          } finally {
            uploads?.close();
            if (zipPath) await rm(zipPath, { force: true }).catch(() => undefined);
          }
        },
      );
      /** The job owns the archive and its file now. */
      archive = null;
      if (zipPath) leftovers.splice(leftovers.indexOf(zipPath), 1);
      const job = await getImportJob(jobId, session.siteId);
      res.status(202).json({ ok: true, jobId, job: job ? jobView(job) : undefined });
    } catch (err) {
      sendServerError(res, "import", err);
    } finally {
      archive?.close();
      for (const leftover of leftovers) await rm(leftover, { force: true }).catch(() => undefined);
    }
  },
);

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
