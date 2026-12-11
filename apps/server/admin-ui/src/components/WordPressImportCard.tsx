// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n/I18nProvider";
import { ProgressBar } from "./ui/ProgressBar";
import { useFeatureEnabled } from "./SessionProvider";

/** What `POST /api/import/wordpress` answers; see `lib/import/wordpress/importer.ts`. */
export interface WordPressImportReport {
  ok: boolean;
  error?: string;
  dryRun?: boolean;
  statusMode?: "draft" | "kept";
  found?: { posts: number; pages: number; attachments: number; categories: number; tags: number; menus?: number; skipped: number };
  created?: { posts: number; pages: number; media: number; categories: number; tags: number; menus?: number; redirects: number };
  homeCandidates?: HomeCandidate[];
  homePage?: string;
  blogPage?: string;
  /** Set for a Justflows Export plugin package. */
  site?: { theme: string; blockTheme: boolean; uploads: boolean; themeAssets: number };
  /** The design changes, when `importDesign` was on. */
  design?: DesignChanges;
  published?: number;
  alreadyImported?: number;
  media?: { toImport: number; reused: number; fromArchive?: number; failed: { url: string; error: string }[] };
  unmapped?: { name: string; count: number }[];
  warnings?: { code: string; count: number; detail?: string }[];
  errors?: string[];
  stopped?: string;
  cancelled?: boolean;
}

/** What a package's design import changes (or, on a preview, would change). */
export interface DesignChanges {
  siteTitle: string | null;
  tagline: string | null;
  logo: boolean;
  favicon: boolean;
  colors: Record<string, string | number>;
  fonts: string[];
  fontFiles: number;
  header: boolean;
  footer: boolean;
  headerMenu: string | null;
  footerMenu: string | null;
}

/** A published page in the export that can become the home page. */
export interface HomeCandidate {
  id: string;
  title: string;
  slug: string;
  suggested: boolean;
}

/** A background import as `GET /api/import/jobs/:id` answers it; see `lib/import/import-jobs.ts`. */
export interface ImportJob {
  id: string;
  status: "running" | "done" | "failed" | "cancelled";
  phase: "parsing" | "terms" | "media" | "entries" | "design" | "redirects";
  done: number;
  total: number;
  progress: number;
  error?: string;
  report?: WordPressImportReport;
}

interface Options {
  importMedia: boolean;
  keepStatus: boolean;
  createRedirects: boolean;
  importDesign: boolean;
}

/** Long lists stay readable: the rest is summed up in one line. */
const LIST_LIMIT = 10;
/** How often a running import is read again. */
export const POLL_MS = 2_000;
/** The error a job carries when the server stopped while it ran. */
const INTERRUPTED = "interrupted";

async function readJob(url: string, init?: RequestInit): Promise<ImportJob | null> {
  const res = await fetch(url, init);
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { job?: ImportJob | null };
  return body.job ?? null;
}

/**
 * Admin → Tools: import a WordPress export. The admin picks the file and the
 * options, can preview what the import will do (a dry run that writes
 * nothing), and then runs it. The import runs on the server as a background
 * job: the card shows its progress, can cancel it, and picks it up again
 * when the page is opened while it runs.
 */
export function WordPressImportCard() {
  const { t } = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [zip, setZip] = useState<File | null>(null);
  const [options, setOptions] = useState<Options>({ importMedia: true, keepStatus: false, createRedirects: false, importDesign: false });
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [result, setResult] = useState<WordPressImportReport | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [cancelling, setCancelling] = useState(false);
  /** Pages from the last preview of this file; the export does not say which was the front page. */
  const [homeCandidates, setHomeCandidates] = useState<HomeCandidate[]>([]);
  const [homePage, setHomePage] = useState("");
  const running = job?.status === "running";
  /** A plan without Redirects gets no redirect option; the server refuses it too. */
  const redirectsAllowed = useFeatureEnabled("feature.redirects");
  /** A plan without Design gets no design import; the server refuses it too. */
  const designAllowed = useFeatureEnabled("feature.design");
  /** A Justflows Export plugin package rather than a plain export file. */
  const isPackage = !!file && file.name.toLowerCase().endsWith(".zip");

  /** Show a job; while it runs, read it again every {@link POLL_MS}. */
  const follow = useCallback((next: ImportJob | null) => {
    setJob(next);
    if (next?.status !== "running") setCancelling(false);
  }, []);

  useEffect(() => {
    let active = true;
    void readJob("/api/import/jobs/current")
      .then((current) => active && current && follow(current))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [follow]);

  useEffect(() => {
    if (!running || !job) return;
    const timer = setTimeout(() => {
      void readJob(`/api/import/jobs/${encodeURIComponent(job.id)}`)
        .then((next) => follow(next ?? { ...job }))
        .catch(() => follow({ ...job }));
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [job, running, follow]);

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(dryRun ? "preview" : "import");
    setResult(null);
    setJob(null);
    try {
      const form = new FormData();
      form.append("dryRun", String(dryRun));
      form.append("importMedia", String(options.importMedia));
      form.append("keepStatus", String(options.keepStatus));
      form.append("createRedirects", String(options.createRedirects && redirectsAllowed));
      if (homePage) form.append("homePage", homePage);
      if (isPackage) form.append("importDesign", String(options.importDesign && designAllowed));
      form.append("file", file);
      if (zip && options.importMedia) form.append("uploads", zip);
      const res = await fetch("/api/import/wordpress", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as WordPressImportReport & { jobId?: string; job?: ImportJob };
      if (res.status === 202 || (res.status === 409 && body.jobId)) {
        follow(body.job ?? (await readJob(`/api/import/jobs/${encodeURIComponent(body.jobId ?? "")}`)));
        return;
      }
      if (res.ok && dryRun) {
        const candidates = body.homeCandidates ?? [];
        setHomeCandidates(candidates);
        /** A package says which page was the front page, so it starts out chosen; a plain export keeps the current one. */
        if (body.site && !homePage) setHomePage(candidates.find((page) => page.suggested)?.id ?? "");
      }
      setResult(res.ok ? body : { ok: false, error: body.error ?? `HTTP ${res.status}` });
    } catch (e) {
      setResult({ ok: false, error: String(e) });
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    if (!job) return;
    setCancelling(true);
    await fetch(`/api/import/jobs/${encodeURIComponent(job.id)}/cancel`, { method: "POST" }).catch(() => undefined);
  }

  async function dismiss() {
    if (!job) return;
    await fetch(`/api/import/jobs/${encodeURIComponent(job.id)}`, { method: "DELETE" }).catch(() => undefined);
    setJob(null);
  }

  function option(key: keyof Options) {
    return (
      <label className="jf-checkrow">
        <input
          type="checkbox"
          checked={options[key]}
          disabled={busy !== null || running}
          onChange={(e) => {
            setOptions((current) => ({ ...current, [key]: e.target.checked }));
            setResult(null);
          }}
        />
        <span>
          <strong>{t(`tools.wordpress.options.${key}`)}</strong>
          <br />
          <span className="jf-field__hint">{t(`tools.wordpress.options.${key}Hint`)}</span>
        </span>
      </label>
    );
  }

  return (
    <div className="jf-card">
      <div className="jf-card__head">
        <h2 className="jf-card__title">{t("tools.wordpress.title")}</h2>
      </div>
      <div className="jf-card__body jf-stack">
        <p className="jf-prose">{t("tools.wordpress.description")}</p>

        <input
          ref={fileRef}
          type="file"
          accept=".xml,text/xml,application/xml,.zip,application/zip"
          style={{ display: "none" }}
          data-testid="wordpress-file"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setResult(null);
            setHomeCandidates([]);
            setHomePage("");
          }}
        />
        <div className="jf-row">
          <button type="button" className="jf-btn" onClick={() => fileRef.current?.click()} disabled={busy !== null || running}>
            {t("tools.wordpress.chooseFile")}
          </button>
          <span className="jf-field__hint">{file ? file.name : t("tools.wordpress.noFile")}</span>
        </div>

        <fieldset className="jf-stack" style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="jf-sr-only">{t("tools.wordpress.options.legend")}</legend>
          {option("importMedia")}
          {options.importMedia && (
            <div className="jf-stack" style={{ paddingInlineStart: "1.6rem" }}>
              <input
                ref={zipRef}
                type="file"
                accept=".zip,application/zip"
                style={{ display: "none" }}
                data-testid="wordpress-uploads"
                onChange={(e) => {
                  setZip(e.target.files?.[0] ?? null);
                  setResult(null);
                }}
              />
              <div className="jf-row">
                <button type="button" className="jf-btn" onClick={() => zipRef.current?.click()} disabled={busy !== null || running}>
                  {t("tools.wordpress.uploads.choose")}
                </button>
                {zip ? (
                  <>
                    <span className="jf-field__hint">{zip.name}</span>
                    <button
                      type="button"
                      className="jf-btn jf-btn--ghost"
                      disabled={busy !== null || running}
                      onClick={() => {
                        setZip(null);
                        if (zipRef.current) zipRef.current.value = "";
                        setResult(null);
                      }}
                    >
                      {t("tools.wordpress.uploads.remove")}
                    </button>
                  </>
                ) : (
                  <span className="jf-field__hint">{t("tools.wordpress.uploads.none")}</span>
                )}
              </div>
              <span className="jf-field__hint">{t("tools.wordpress.uploads.hint")}</span>
            </div>
          )}
          {option("keepStatus")}
          {redirectsAllowed && option("createRedirects")}
          {isPackage && designAllowed && option("importDesign")}
        </fieldset>

        {homeCandidates.length > 0 && (
          <div className="jf-field">
            <label className="jf-field__label" htmlFor="wordpress-home-page">
              {t("tools.wordpress.homePage.label")}
            </label>
            <select
              id="wordpress-home-page"
              className="jf-input"
              value={homePage}
              disabled={busy !== null || running}
              onChange={(e) => setHomePage(e.target.value)}
            >
              <option value="">{t("tools.wordpress.homePage.keep")}</option>
              {homeCandidates.map((page) => (
                <option key={page.id} value={page.id}>
                  {page.suggested ? t("tools.wordpress.homePage.suggested", { title: page.title }) : page.title}
                </option>
              ))}
            </select>
            <span className="jf-field__hint">{t("tools.wordpress.homePage.hint")}</span>
          </div>
        )}

        <div className="jf-row">
          <button type="button" className="jf-btn" onClick={() => run(true)} disabled={!file || busy !== null || running}>
            {busy === "preview" ? t(zip && options.importMedia ? "tools.wordpress.uploading" : "tools.wordpress.previewing") : t("tools.wordpress.preview")}
          </button>
          <button type="button" className="jf-btn jf-btn--primary" onClick={() => run(false)} disabled={!file || busy !== null || running}>
            {busy === "import" && zip && options.importMedia
              ? t("tools.wordpress.uploading")
              : busy === "import" || running
                ? t("tools.wordpress.importing")
                : t("tools.wordpress.import")}
          </button>
        </div>

        {job && <JobStatus job={job} cancelling={cancelling} onCancel={cancel} onDismiss={dismiss} />}
        {result && <ImportResult result={result} />}
      </div>
    </div>
  );
}

function JobStatus({ job, cancelling, onCancel, onDismiss }: { job: ImportJob; cancelling: boolean; onCancel: () => void; onDismiss: () => void }) {
  const { t } = useT();
  if (job.status === "running") {
    const label = t(`tools.wordpress.job.phase.${job.phase}`);
    return (
      <div className="jf-stack" aria-live="polite">
        <div className="jf-row" style={{ justifyContent: "space-between" }}>
          <strong>{label}</strong>
          {job.total > 0 && <span className="jf-field__hint">{t("tools.wordpress.job.count", { done: job.done, total: job.total })}</span>}
        </div>
        <ProgressBar value={job.progress} max={100} label={t("tools.wordpress.job.progressLabel")} />
        <p className="jf-field__hint" style={{ margin: 0 }}>{t("tools.wordpress.job.running")}</p>
        <div className="jf-row">
          <button type="button" className="jf-btn jf-btn--danger" onClick={onCancel} disabled={cancelling}>
            {cancelling ? t("tools.wordpress.job.cancelling") : t("tools.wordpress.job.cancel")}
          </button>
        </div>
      </div>
    );
  }
  const dismiss = (
    <div className="jf-row">
      <button type="button" className="jf-btn" onClick={onDismiss}>
        {t("tools.wordpress.job.dismiss")}
      </button>
    </div>
  );
  if (job.status === "failed") {
    return (
      <div className="jf-stack">
        <div className="jf-alert jf-alert--error" role="alert">
          {job.error === INTERRUPTED ? (
            t("tools.wordpress.job.interrupted")
          ) : (
            <>
              <strong>{t("tools.wordpress.importFailed")}</strong>&nbsp;{job.error}
            </>
          )}
        </div>
        {dismiss}
      </div>
    );
  }
  return (
    <div className="jf-stack">
      {job.report ? (
        <ImportResult result={{ ...job.report, ok: true, cancelled: job.status === "cancelled" || job.report.cancelled }} />
      ) : (
        <div className="jf-alert jf-alert--warning" role="status">
          {t("tools.wordpress.job.cancelledTitle")}
        </div>
      )}
      {dismiss}
    </div>
  );
}

function ImportResult({ result }: { result: WordPressImportReport }) {
  const { t } = useT();
  if (!result.ok) {
    return (
      <div className="jf-alert jf-alert--error" role="alert">
        <strong>{t("tools.wordpress.importFailed")}</strong>&nbsp;{result.error}
      </div>
    );
  }
  const created = result.created ?? { posts: 0, pages: 0, media: 0, categories: 0, tags: 0, menus: 0, redirects: 0 };
  const media = result.media ?? { toImport: 0, reused: 0, failed: [] };
  const lines: string[] = [
    t("tools.wordpress.result.posts", { count: created.posts }),
    t("tools.wordpress.result.pages", { count: created.pages }),
    t("tools.wordpress.result.media", { count: result.dryRun ? media.toImport : created.media }),
    t("tools.wordpress.result.categories", { count: created.categories }),
    t("tools.wordpress.result.tags", { count: created.tags }),
  ];
  if (created.menus) lines.push(t("tools.wordpress.result.menus", { count: created.menus }));
  if (result.homePage) lines.push(t(result.dryRun ? "tools.wordpress.result.homePagePreview" : "tools.wordpress.result.homePage", { title: result.homePage }));
  if (result.blogPage) lines.push(t(result.dryRun ? "tools.wordpress.result.blogPagePreview" : "tools.wordpress.result.blogPage", { title: result.blogPage }));
  if (result.site?.themeAssets) lines.push(t("tools.wordpress.result.themeAssets", { count: result.site.themeAssets }));
  if (result.statusMode === "kept") lines.push(t("tools.wordpress.result.published", { count: result.published ?? 0 }));
  if (!result.dryRun && created.redirects) lines.push(t("tools.wordpress.result.redirects", { count: created.redirects }));
  if (media.fromArchive) lines.push(t("tools.wordpress.result.mediaFromArchive", { count: media.fromArchive }));
  if (media.reused) lines.push(t("tools.wordpress.result.mediaReused", { count: media.reused }));
  if (result.alreadyImported) lines.push(t("tools.wordpress.result.alreadyImported", { count: result.alreadyImported }));
  if (result.found?.skipped) lines.push(t("tools.wordpress.result.skipped", { count: result.found.skipped }));

  return (
    <div className="jf-stack" aria-live="polite">
      <div className={`jf-alert ${result.dryRun || result.cancelled ? "jf-alert--warning" : "jf-alert--success"}`} role="status">
        <div>
          <strong>
            {result.dryRun
              ? t("tools.wordpress.previewTitle")
              : result.cancelled
                ? t("tools.wordpress.job.cancelledTitle")
                : `✓ ${t("tools.wordpress.importComplete")}`}
          </strong>
          <p style={{ margin: "0.4rem 0 0" }}>
            {t(result.statusMode === "kept" ? "tools.wordpress.result.statusKept" : "tools.wordpress.result.statusDrafts")}
          </p>
          <ul style={{ margin: "0.4rem 0 0", paddingInlineStart: "1.1rem" }}>
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>

      {result.design && <DesignList design={result.design} preview={!!result.dryRun} />}

      {result.stopped && (
        <div className="jf-alert jf-alert--error" role="alert">
          {t("tools.wordpress.stopped", { reason: result.stopped })}
        </div>
      )}

      {!!result.warnings?.length && (
        <Section title={t("tools.wordpress.warningsTitle")}>
          {result.warnings.map((warning, i) => (
            <li key={`${warning.code}-${i}`}>
              {t(`tools.wordpress.warnings.${warning.code}`, { count: warning.count })}
              {warning.detail ? ` (${warning.detail})` : ""}
            </li>
          ))}
        </Section>
      )}

      {!!result.unmapped?.length && (
        <Section title={t("tools.wordpress.unmappedTitle")} hint={t("tools.wordpress.unmappedHint")}>
          {limited(result.unmapped, (item) => (
            <li key={item.name}>
              <code>{item.name}</code> × {item.count}
            </li>
          ), t)}
        </Section>
      )}

      {!!media.failed.length && (
        <Section title={t("tools.wordpress.mediaFailedTitle")}>
          {limited(media.failed, (item) => (
            <li key={item.url}>
              <code>{item.url}</code>: {item.error}
            </li>
          ), t)}
        </Section>
      )}

      {!!result.errors?.length && (
        <Section title={t("tools.wordpress.errorsTitle")}>
          {limited(result.errors, (error, i) => <li key={i}>{error}</li>, t)}
        </Section>
      )}
    </div>
  );
}

/** The design changes, one line each. Colours also show as swatches. */
function DesignList({ design, preview }: { design: DesignChanges; preview: boolean }) {
  const { t } = useT();
  const colors = Object.values(design.colors).map(String);
  return (
    <Section title={t(preview ? "tools.wordpress.design.previewTitle" : "tools.wordpress.design.title")}>
      {design.siteTitle && <li>{t("tools.wordpress.design.siteTitle", { title: design.siteTitle })}</li>}
      {design.tagline && <li>{t("tools.wordpress.design.tagline", { tagline: design.tagline })}</li>}
      {design.logo && <li>{t("tools.wordpress.design.logo")}</li>}
      {design.favicon && <li>{t("tools.wordpress.design.favicon")}</li>}
      {colors.length > 0 && (
        <li>
          <span>{t("tools.wordpress.design.colors", { values: colors.join(", ") })}</span>{" "}
          {colors.map((color) => (
            <span
              key={color}
              aria-hidden="true"
              style={{ display: "inline-block", width: "0.9em", height: "0.9em", marginInlineEnd: "0.2rem", verticalAlign: "middle", borderRadius: "3px", border: "1px solid var(--jf-border, #ccc)", background: color }}
            />
          ))}
        </li>
      )}
      {design.fonts.length > 0 && (
        <li>
          {t("tools.wordpress.design.fonts", { names: design.fonts.join(", ") })}
          {design.fontFiles > 0 && ` (${t("tools.wordpress.design.fontFiles", { count: design.fontFiles })})`}
        </li>
      )}
      {design.header && <li>{t("tools.wordpress.design.header")}</li>}
      {design.headerMenu && <li>{t("tools.wordpress.design.headerMenu", { name: design.headerMenu })}</li>}
      {design.footer && <li>{t("tools.wordpress.design.footer")}</li>}
      {design.footerMenu && <li>{t("tools.wordpress.design.footerMenu", { name: design.footerMenu })}</li>}
    </Section>
  );
}

function limited<T>(items: T[], render: (item: T, index: number) => ReactNode, t: (key: string, vars?: Record<string, string | number>) => string) {
  const shown = items.slice(0, LIST_LIMIT).map(render);
  if (items.length > LIST_LIMIT) shown.push(<li key="more">{t("tools.wordpress.more", { count: items.length - LIST_LIMIT })}</li>);
  return shown;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <strong>{title}</strong>
      {hint && <p className="jf-field__hint" style={{ margin: "0.2rem 0 0" }}>{hint}</p>}
      <ul style={{ margin: "0.4rem 0 0", paddingInlineStart: "1.1rem" }}>{children}</ul>
    </div>
  );
}
