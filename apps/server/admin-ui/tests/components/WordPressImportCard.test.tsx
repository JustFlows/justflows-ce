// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../src/i18n/I18nProvider", () => ({
  useT: () => ({
    t: (key: string, vars?: Record<string, string | number>) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
  }),
}));
const disabledFeatures = vi.hoisted(() => new Set<string>());
vi.mock("../../src/components/SessionProvider", () => ({
  useFeatureEnabled: (key: string) => !disabledFeatures.has(key),
}));
import { WordPressImportCard } from "../../src/components/WordPressImportCard";

afterEach(() => {
  disabledFeatures.clear();
  cleanup();
  vi.unstubAllGlobals();
});

const report = {
  ok: true,
  dryRun: true,
  statusMode: "draft",
  found: { posts: 3, pages: 1, attachments: 1, categories: 2, tags: 2, skipped: 2 },
  created: { posts: 3, pages: 1, media: 0, categories: 2, tags: 2, redirects: 0 },
  published: 0,
  alreadyImported: 0,
  media: { toImport: 2, reused: 0, failed: [] },
  unmapped: [{ name: "acme/slider", count: 4 }],
  warnings: [{ code: "pageParents", count: 1 }],
  errors: [],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * Answers the upload with `body`, and job reads from `jobs` in turn (the
 * last one repeats). Returns the mock and the calls made to the upload.
 */
function stubFetch(body: unknown, status = 200, jobs: { current?: unknown; reads?: unknown[] } = {}) {
  const reads = [...(jobs.reads ?? [])];
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === "/api/import/jobs/current") return json({ job: jobs.current ?? null });
    if (url === "/api/import/wordpress") return json(body, status);
    if (url.startsWith("/api/import/jobs/") && !url.endsWith("/cancel") && _init?.method !== "DELETE") {
      return json({ job: reads.length > 1 ? reads.shift() : reads[0] });
    }
    return json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
  const uploads = () => fetchMock.mock.calls.filter(([url]) => url === "/api/import/wordpress");
  return Object.assign(fetchMock, { uploads });
}

const runningJob = { id: "job-1", status: "running", phase: "media", done: 2, total: 4, progress: 28 };

function chooseFile() {
  const input = screen.getByTestId("wordpress-file") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(["<rss/>"], "export.xml", { type: "text/xml" })] } });
}

describe("WordPress import card", () => {
  it("waits for a file, then previews with the chosen options", async () => {
    const fetchMock = stubFetch(report);
    render(<WordPressImportCard />);
    const preview = screen.getByRole("button", { name: "tools.wordpress.preview" });
    const run = screen.getByRole("button", { name: "tools.wordpress.import" });
    expect((preview as HTMLButtonElement).disabled).toBe(true);
    expect((run as HTMLButtonElement).disabled).toBe(true);

    chooseFile();
    expect(screen.getByText("export.xml")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /^tools\.wordpress\.options\.createRedirects/ }));
    fireEvent.click(preview);

    await waitFor(() => expect(screen.getByText("tools.wordpress.previewTitle")).toBeTruthy());
    const form = fetchMock.uploads()[0]![1]!.body as FormData;
    expect(Object.fromEntries([...form.entries()].filter(([key]) => key !== "file"))).toEqual({
      dryRun: "true",
      importMedia: "true",
      keepStatus: "false",
      createRedirects: "true",
    });
    expect(screen.getByText("tools.wordpress.result.statusDrafts")).toBeTruthy();
    expect(screen.getByText('tools.wordpress.result.media {"count":2}')).toBeTruthy();
    expect(screen.getByText('tools.wordpress.warnings.pageParents {"count":1}')).toBeTruthy();
    expect(screen.getByText("acme/slider")).toBeTruthy();
  });

  it("runs the import as a background job, shows its progress, then the report", async () => {
    const finished = {
      ...report,
      dryRun: false,
      statusMode: "kept",
      published: 2,
      created: { ...report.created, media: 1, redirects: 4 },
      media: { toImport: 2, reused: 0, failed: [{ url: "https://old.example.com/wp-content/uploads/a.pdf", error: "HTTP 404" }] },
      errors: Array.from({ length: 12 }, (_, i) => `Entry ${i}: failed`),
    };
    const fetchMock = stubFetch({ ok: true, jobId: "job-1", job: runningJob }, 202, {
      reads: [{ ...runningJob, phase: "entries", done: 3, total: 4, progress: 84 }, { ...runningJob, status: "done", progress: 100, report: finished }],
    });
    render(<WordPressImportCard />);
    chooseFile();
    fireEvent.click(screen.getByRole("checkbox", { name: /^tools\.wordpress\.options\.keepStatus/ }));
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.import" }));

    await waitFor(() => expect(screen.getByText("tools.wordpress.job.phase.media")).toBeTruthy());
    const form = fetchMock.uploads()[0]![1]!.body as FormData;
    expect(form.get("dryRun")).toBe("false");
    expect(form.get("keepStatus")).toBe("true");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("28");
    expect(screen.getByText('tools.wordpress.job.count {"done":2,"total":4}')).toBeTruthy();
    expect((screen.getByRole("button", { name: "tools.wordpress.importing" }) as HTMLButtonElement).disabled).toBe(true);

    await waitFor(() => expect(screen.getByText("tools.wordpress.job.phase.entries")).toBeTruthy(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText(/tools\.wordpress\.importComplete/)).toBeTruthy(), { timeout: 3000 });
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/import/jobs/job-1")).toBe(true);
    expect(screen.getByText('tools.wordpress.result.published {"count":2}')).toBeTruthy();
    expect(screen.getByText('tools.wordpress.result.redirects {"count":4}')).toBeTruthy();
    expect(screen.getByText("https://old.example.com/wp-content/uploads/a.pdf")).toBeTruthy();
    expect(screen.getByText("Entry 9: failed")).toBeTruthy();
    expect(screen.queryByText("Entry 10: failed")).toBeNull();
    expect(screen.getByText('tools.wordpress.more {"count":2}')).toBeTruthy();
  }, 10_000);

  it("picks up a running import when the page opens, and cancels it", async () => {
    const fetchMock = stubFetch({}, 200, {
      current: runningJob,
      reads: [{ ...runningJob, status: "cancelled", report: { ...report, dryRun: false, cancelled: true } }],
    });
    render(<WordPressImportCard />);
    await waitFor(() => expect(screen.getByText("tools.wordpress.job.phase.media")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.job.cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "tools.wordpress.job.cancelling" })).toBeTruthy());
    expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/import/jobs/job-1/cancel" && init?.method === "POST")).toBe(true);
    await waitFor(() => expect(screen.getByText("tools.wordpress.job.cancelledTitle")).toBeTruthy(), { timeout: 3000 });
  }, 10_000);

  it("explains an interrupted import, and dismisses it", async () => {
    const fetchMock = stubFetch({}, 200, { current: { ...runningJob, status: "failed", error: "interrupted" } });
    render(<WordPressImportCard />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("tools.wordpress.job.interrupted"));
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.job.dismiss" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/import/jobs/job-1" && init?.method === "DELETE")).toBe(true);
  });

  it("shows the server's error", async () => {
    stubFetch({ error: "File does not appear to be a WordPress WXR export" }, 422);
    render(<WordPressImportCard />);
    chooseFile();
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.import" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("File does not appear to be a WordPress WXR export"));
  });

  it("sends an uploads .zip with the export, and drops it when media import is off", async () => {
    const fetchMock = stubFetch({ ...report, media: { toImport: 2, reused: 0, fromArchive: 2, failed: [] } });
    render(<WordPressImportCard />);
    chooseFile();
    expect(screen.getByText("tools.wordpress.uploads.none")).toBeTruthy();
    const zip = new File(["PK"], "uploads.zip", { type: "application/zip" });
    fireEvent.change(screen.getByTestId("wordpress-uploads"), { target: { files: [zip] } });
    expect(screen.getByText("uploads.zip")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(screen.getByText("tools.wordpress.previewTitle")).toBeTruthy());
    expect((fetchMock.uploads()[0]![1]!.body as FormData).get("uploads")).toBeInstanceOf(File);
    expect(screen.getByText('tools.wordpress.result.mediaFromArchive {"count":2}')).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: /^tools\.wordpress\.options\.importMedia/ }));
    expect(screen.queryByTestId("wordpress-uploads")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(fetchMock.uploads()).toHaveLength(2));
    expect((fetchMock.uploads()[1]![1]!.body as FormData).get("uploads")).toBeNull();
  });

  it("removes a chosen .zip", () => {
    stubFetch({});
    render(<WordPressImportCard />);
    fireEvent.change(screen.getByTestId("wordpress-uploads"), { target: { files: [new File(["PK"], "uploads.zip")] } });
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.uploads.remove" }));
    expect(screen.queryByText("uploads.zip")).toBeNull();
    expect(screen.getByText("tools.wordpress.uploads.none")).toBeTruthy();
  });

  it("offers the previewed pages as the home page, keeps the current one by default, and sends the choice", async () => {
    const fetchMock = stubFetch({
      ...report,
      created: { ...report.created, menus: 2 },
      homeCandidates: [
        { id: "20", title: "About", slug: "about", suggested: false },
        { id: "7", title: "Home", slug: "home", suggested: true },
      ],
    });
    render(<WordPressImportCard />);
    expect(screen.queryByLabelText("tools.wordpress.homePage.label")).toBeNull();
    chooseFile();
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(screen.getByLabelText("tools.wordpress.homePage.label")).toBeTruthy());
    expect(screen.getByText('tools.wordpress.result.menus {"count":2}')).toBeTruthy();

    const select = screen.getByLabelText("tools.wordpress.homePage.label") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "tools.wordpress.homePage.keep",
      "About",
      'tools.wordpress.homePage.suggested {"title":"Home"}',
    ]);
    expect((fetchMock.uploads()[0]![1]!.body as FormData).get("homePage")).toBeNull();

    fireEvent.change(select, { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(fetchMock.uploads()).toHaveLength(2));
    expect((fetchMock.uploads()[1]![1]!.body as FormData).get("homePage")).toBe("7");
  });

  it("names the home page in the report", async () => {
    stubFetch({ ...report, homePage: "Home" });
    render(<WordPressImportCard />);
    chooseFile();
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(screen.getByText('tools.wordpress.result.homePagePreview {"title":"Home"}')).toBeTruthy());
  });

  it("offers no redirects when the plan turns Redirects off", async () => {
    disabledFeatures.add("feature.redirects");
    const fetchMock = stubFetch(report);
    render(<WordPressImportCard />);
    expect(screen.queryByRole("checkbox", { name: /^tools\.wordpress\.options\.createRedirects/ })).toBeNull();
    chooseFile();
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(fetchMock.uploads()).toHaveLength(1));
    expect((fetchMock.uploads()[0]![1]!.body as FormData).get("createRedirects")).toBe("false");
  });

  it("offers Import design for a Justflows Export package, off by default, and sends it", async () => {
    const fetchMock = stubFetch(report);
    render(<WordPressImportCard />);
    chooseFile();
    expect(screen.queryByRole("checkbox", { name: /^tools\.wordpress\.options\.importDesign/ })).toBeNull();
    choosePackage();
    const design = screen.getByRole("checkbox", { name: /^tools\.wordpress\.options\.importDesign/ }) as HTMLInputElement;
    expect(design.checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(fetchMock.uploads()).toHaveLength(1));
    expect((fetchMock.uploads()[0]![1]!.body as FormData).get("importDesign")).toBe("false");
    fireEvent.click(design);
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(fetchMock.uploads()).toHaveLength(2));
    expect((fetchMock.uploads()[1]![1]!.body as FormData).get("importDesign")).toBe("true");
  });

  it("does not offer Import design without Design on the plan", () => {
    disabledFeatures.add("feature.design");
    stubFetch(report);
    render(<WordPressImportCard />);
    choosePackage();
    expect(screen.queryByRole("checkbox", { name: /^tools\.wordpress\.options\.importDesign/ })).toBeNull();
  });

  it("picks the package's front page and lists the design changes", async () => {
    stubFetch({
      ...report,
      homeCandidates: [
        { id: "6", title: "About us", slug: "about-us", suggested: false },
        { id: "4", title: "Welcome home", slug: "welcome-home", suggested: true },
      ],
      blogPage: "Journal",
      site: { theme: "Twenty Twenty-Five", blockTheme: true, uploads: false, themeAssets: 1 },
      design: {
        siteTitle: "Acme Studio",
        tagline: null,
        logo: true,
        favicon: false,
        colors: { "--color-primary": "#d9480f", "--color-bg": "#fdf6ec" },
        fonts: ["Manrope"],
        fontFiles: 1,
        header: true,
        footer: true,
        headerMenu: "Main navigation",
        footerMenu: null,
      },
    });
    render(<WordPressImportCard />);
    choosePackage();
    fireEvent.click(screen.getByRole("button", { name: "tools.wordpress.preview" }));
    await waitFor(() => expect(screen.getByText("tools.wordpress.design.previewTitle")).toBeTruthy());
    expect((screen.getByLabelText("tools.wordpress.homePage.label") as HTMLSelectElement).value).toBe("4");
    expect(screen.getByText('tools.wordpress.result.blogPagePreview {"title":"Journal"}')).toBeTruthy();
    expect(screen.getByText('tools.wordpress.result.themeAssets {"count":1}')).toBeTruthy();
    expect(screen.getByText('tools.wordpress.design.siteTitle {"title":"Acme Studio"}')).toBeTruthy();
    expect(screen.getByText("tools.wordpress.design.logo")).toBeTruthy();
    expect(screen.queryByText("tools.wordpress.design.favicon")).toBeNull();
    expect(screen.getByText('tools.wordpress.design.colors {"values":"#d9480f, #fdf6ec"}')).toBeTruthy();
    expect(screen.getByText('tools.wordpress.design.fonts {"names":"Manrope"} (tools.wordpress.design.fontFiles {"count":1})')).toBeTruthy();
    expect(screen.getByText('tools.wordpress.design.headerMenu {"name":"Main navigation"}')).toBeTruthy();
    expect(screen.getByText("tools.wordpress.design.footer")).toBeTruthy();
  });
});

function choosePackage() {
  const input = screen.getByTestId("wordpress-file") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(["PK"], "justflows-export.zip", { type: "application/zip" })] } });
}
