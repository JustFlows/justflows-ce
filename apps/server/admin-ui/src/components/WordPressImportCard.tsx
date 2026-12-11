// SPDX-License-Identifier: MIT
import { useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n/I18nProvider";

/** What `POST /api/import/wordpress` answers; see `lib/import/wordpress/importer.ts`. */
export interface WordPressImportReport {
  ok: boolean;
  error?: string;
  dryRun?: boolean;
  statusMode?: "draft" | "kept";
  found?: { posts: number; pages: number; attachments: number; categories: number; tags: number; skipped: number };
  created?: { posts: number; pages: number; media: number; categories: number; tags: number; redirects: number };
  published?: number;
  alreadyImported?: number;
  media?: { toImport: number; reused: number; failed: { url: string; error: string }[] };
  unmapped?: { name: string; count: number }[];
  warnings?: { code: string; count: number; detail?: string }[];
  errors?: string[];
  stopped?: string;
}

interface Options {
  importMedia: boolean;
  keepStatus: boolean;
  createRedirects: boolean;
}

/** Long lists stay readable: the rest is summed up in one line. */
const LIST_LIMIT = 10;

/**
 * Admin → Tools: import a WordPress export. The admin picks the file and the
 * options, can preview what the import will do (a dry run that writes
 * nothing), and then runs it.
 */
export function WordPressImportCard() {
  const { t } = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [options, setOptions] = useState<Options>({ importMedia: true, keepStatus: false, createRedirects: false });
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [result, setResult] = useState<WordPressImportReport | null>(null);

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(dryRun ? "preview" : "import");
    setResult(null);
    try {
      const form = new FormData();
      form.append("dryRun", String(dryRun));
      form.append("importMedia", String(options.importMedia));
      form.append("keepStatus", String(options.keepStatus));
      form.append("createRedirects", String(options.createRedirects));
      form.append("file", file);
      const res = await fetch("/api/import/wordpress", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as WordPressImportReport;
      setResult(res.ok ? body : { ok: false, error: body.error ?? `HTTP ${res.status}` });
    } catch (e) {
      setResult({ ok: false, error: String(e) });
    } finally {
      setBusy(null);
    }
  }

  function option(key: keyof Options) {
    return (
      <label className="jf-checkrow">
        <input
          type="checkbox"
          checked={options[key]}
          disabled={busy !== null}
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
          accept=".xml,text/xml,application/xml"
          style={{ display: "none" }}
          data-testid="wordpress-file"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setResult(null);
          }}
        />
        <div className="jf-row">
          <button type="button" className="jf-btn" onClick={() => fileRef.current?.click()} disabled={busy !== null}>
            {t("tools.wordpress.chooseFile")}
          </button>
          <span className="jf-field__hint">{file ? file.name : t("tools.wordpress.noFile")}</span>
        </div>

        <fieldset className="jf-stack" style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="jf-sr-only">{t("tools.wordpress.options.legend")}</legend>
          {option("importMedia")}
          {option("keepStatus")}
          {option("createRedirects")}
        </fieldset>

        <div className="jf-row">
          <button type="button" className="jf-btn" onClick={() => run(true)} disabled={!file || busy !== null}>
            {busy === "preview" ? t("tools.wordpress.previewing") : t("tools.wordpress.preview")}
          </button>
          <button type="button" className="jf-btn jf-btn--primary" onClick={() => run(false)} disabled={!file || busy !== null}>
            {busy === "import" ? t("tools.wordpress.importing") : t("tools.wordpress.import")}
          </button>
        </div>

        {result && <ImportResult result={result} />}
      </div>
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
  const created = result.created ?? { posts: 0, pages: 0, media: 0, categories: 0, tags: 0, redirects: 0 };
  const media = result.media ?? { toImport: 0, reused: 0, failed: [] };
  const lines: string[] = [
    t("tools.wordpress.result.posts", { count: created.posts }),
    t("tools.wordpress.result.pages", { count: created.pages }),
    t("tools.wordpress.result.media", { count: result.dryRun ? media.toImport : created.media }),
    t("tools.wordpress.result.categories", { count: created.categories }),
    t("tools.wordpress.result.tags", { count: created.tags }),
  ];
  if (result.statusMode === "kept") lines.push(t("tools.wordpress.result.published", { count: result.published ?? 0 }));
  if (!result.dryRun && created.redirects) lines.push(t("tools.wordpress.result.redirects", { count: created.redirects }));
  if (media.reused) lines.push(t("tools.wordpress.result.mediaReused", { count: media.reused }));
  if (result.alreadyImported) lines.push(t("tools.wordpress.result.alreadyImported", { count: result.alreadyImported }));
  if (result.found?.skipped) lines.push(t("tools.wordpress.result.skipped", { count: result.found.skipped }));

  return (
    <div className="jf-stack" aria-live="polite">
      <div className={`jf-alert ${result.dryRun ? "jf-alert--warning" : "jf-alert--success"}`} role="status">
        <div>
          <strong>{result.dryRun ? t("tools.wordpress.previewTitle") : `✓ ${t("tools.wordpress.importComplete")}`}</strong>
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
