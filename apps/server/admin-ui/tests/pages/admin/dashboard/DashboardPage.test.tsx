import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider } from "@components/SessionProvider";
import { PluginMenuProvider } from "../../../../src/components/PluginMenuProvider";
import { I18nProvider } from "../../../../src/i18n/I18nProvider";
import { expectNoCriticalAxe } from "../../../helpers/a11y";
import DashboardPage, { firstName, MAX_HOME_CARDS } from "../../../../src/pages/admin/dashboard/DashboardPage";

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
}

type Recorded = { method: string; url: string; body: unknown };

function mockFetch(
  opts: {
    role?: string;
    preferences?: Record<string, unknown>;
    preferencesFails?: boolean;
    setup?: Array<{ id: string; done: boolean; href: string }>;
    pluginSteps?: Array<Record<string, unknown>>;
    themeSteps?: Array<Record<string, unknown>>;
    news?: Array<Record<string, unknown>>;
    /** News ids this administrator dismissed before the page loaded. */
    newsDismissed?: string[];
    /** The session's site is the installation root (default true). */
    installationRoot?: boolean;
    stepStatus?: Record<string, boolean>;
    pendingComments?: number;
    drafts?: Array<Record<string, unknown>>;
    displayName?: string;
    panels?: Array<Record<string, unknown>>;
    menu?: Array<Record<string, unknown>>;
    /** Plugin routes by path (query left off), such as a card's visibility route. */
    routes?: Record<string, unknown>;
    /** URL prefixes that answer 500 until `failing.clear()`. */
    failing?: Set<string>;
  } = {},
): { calls: Recorded[] } {
  const calls: Recorded[] = [];
  const role = opts.role ?? "administrator";
  const newsDismissed = new Set(opts.newsDismissed ?? []);
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (opts.failing && [...opts.failing].some((prefix) => url.startsWith(prefix))) return jsonResponse({ error: "Server error" }, 500);

      if (url === "/api/auth/me") {
        return jsonResponse({ id: "self", email: "self@example.com", role, installationRoot: opts.installationRoot ?? true, displayName: opts.displayName });
      }
      if (url === "/api/preferences" || url.startsWith("/api/preferences/")) {
        if (opts.preferencesFails) return Promise.reject(new Error("offline"));
        if (method === "GET") return jsonResponse({ preferences: opts.preferences ?? {} });
        return jsonResponse({ ok: true });
      }
      if (url.startsWith("/api/dashboard/setup/theme-steps/") && method === "PUT") {
        const id = decodeURIComponent(url.split("/").pop()!);
        return jsonResponse({ themeSteps: (opts.themeSteps ?? []).map((step) => (step.id === id ? { ...step, done: true } : step)) });
      }
      /** News remembers what was dismissed, like the server: Home shows three, All news shows everything. */
      if (url === "/api/dashboard/news") {
        const all = opts.news ?? [];
        return jsonResponse({ enabled: true, items: all.filter((item) => !newsDismissed.has(String(item.id))).slice(0, 3), total: all.length });
      }
      if (url === "/api/dashboard/news/all") return jsonResponse({ enabled: true, items: (opts.news ?? []).map((item) => ({ ...item, dismissed: newsDismissed.has(String(item.id)) })) });
      if (url.startsWith("/api/dashboard/news/") && method === "POST") {
        const [, id, action] = /^\/api\/dashboard\/news\/([^/]+)\/(dismiss|restore)$/.exec(url) ?? [];
        if (id && action === "dismiss") newsDismissed.add(decodeURIComponent(id));
        if (id && action === "restore") newsDismissed.delete(decodeURIComponent(id));
        return jsonResponse({ ok: true });
      }
      if (url === "/api/dashboard/setup") {
        return role === "administrator" ? jsonResponse({ steps: opts.setup ?? [], pluginSteps: opts.pluginSteps ?? [], themeSteps: opts.themeSteps ?? [] }) : jsonResponse({ error: "Forbidden" }, 403);
      }
      if (opts.stepStatus && url.split("?")[0]! in opts.stepStatus) return jsonResponse({ done: opts.stepStatus[url.split("?")[0]!] });
      if (opts.routes && url.split("?")[0]! in opts.routes) return jsonResponse(opts.routes[url.split("?")[0]!]);
      if (url === "/api/plugins/dashboard-panels") return jsonResponse({ panels: opts.panels ?? [] });
      if (url === "/api/plugins/admin-menu") return jsonResponse({ items: opts.menu ?? [] });
      if (url.startsWith("/api/comments")) return jsonResponse({ comments: [], total: opts.pendingComments ?? 0 });
      if (url === "/api/content?status=draft&limit=5") return jsonResponse({ items: opts.drafts ?? [] });
      if (url.startsWith("/api/content")) return jsonResponse({ items: [] });
      return jsonResponse({});
    }),
  );
  return { calls };
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <SessionProvider>
        <PluginMenuProvider>
          <I18nProvider>
            <DashboardPage />
          </I18nProvider>
        </PluginMenuProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
}

const OPEN_STEPS = [
  { id: "identity", done: true, href: "/admin/themes/customize" },
  { id: "page", done: false, href: "/admin/content/new?type=page" },
];

describe("Home layout", () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });
  afterEach(() => vi.unstubAllGlobals());

  it("greets the person by first name and repeats neither the menu nor Create", async () => {
    mockFetch({ displayName: "Sam Kerr", setup: OPEN_STEPS });
    const { container } = renderDashboard();
    expect(await screen.findByRole("heading", { level: 1, name: /, Sam$/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^New / })).toBeNull();
    /** The old discovery tiles are gone; help lives in the account menu. */
    expect(screen.queryByRole("link", { name: /Documentation/ })).toBeNull();
    await screen.findByRole("region", { name: "Finish setting up your site" });
    await expectNoCriticalAxe(container);
  });

  it("puts setup beside what needs attention", async () => {
    mockFetch({ setup: OPEN_STEPS });
    const { container } = renderDashboard();
    const setup = await screen.findByRole("region", { name: "Finish setting up your site" });
    const attention = screen.getByRole("region", { name: "Needs your attention" });
    const pair = container.querySelector(".jf-home__pair")!;
    expect(pair.contains(setup) && pair.contains(attention)).toBe(true);
  });

  it("shows plugins' small cards as the number row and wide cards after the drafts", async () => {
    mockFetch({
      panels: [
        { pluginId: "justflows.analytics", id: "visitors", title: "Visitors today", app: "visitors" },
        { pluginId: "justflows.shop", id: "orders", title: "Orders", app: "orders", size: "small" },
        { pluginId: "justflows.bookings", id: "week", title: "This week", app: "week", size: "wide" },
      ],
    });
    const { container } = renderDashboard();
    await screen.findByRole("region", { name: "Visitors today" });
    const row = container.querySelector(".jf-home__stats")!;
    expect(within(row as HTMLElement).getAllByRole("region")).toHaveLength(2);
    const week = screen.getByRole("region", { name: "This week" });
    expect(row.contains(week)).toBe(false);
    const drafts = screen.getByRole("region", { name: "Continue where you left off" });
    expect(drafts.compareDocumentPosition(week) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts a plugin's top card first, hidden until its app shows it", async () => {
    mockFetch({
      panels: [
        { pluginId: "justflows.shop", id: "orders", title: "Orders", app: "orders" },
        { pluginId: "acme.review", id: "verify", title: "Verify your workspace", app: "verify", placement: "top" },
      ],
    });
    const { container } = renderDashboard();
    const top = await screen.findByRole("region", { name: "Verify your workspace" });
    expect(top).toHaveClass("jf-plugin-panel--hidden");
    const row = container.querySelector(".jf-home__stats")!;
    expect(row.contains(top)).toBe(false);
    expect(top.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("loads a card with a visibility route only once the plugin says it has something to show", async () => {
    const { calls } = mockFetch({
      panels: [
        { pluginId: "justflows.shop", id: "orders", title: "Orders", app: "orders" },
        { pluginId: "acme.review", id: "verify", title: "Verify your workspace", app: "verify", placement: "top", visibilityUrl: "/api/review/owner/summary" },
        { pluginId: "acme.quotes", id: "open", title: "Open quotes", app: "open", visibilityUrl: "/api/quotes/summary" },
      ],
      routes: { "/api/review/owner/summary": { visible: false }, "/api/quotes/summary": { visible: true } },
    });
    const { container } = renderDashboard();
    await screen.findByRole("region", { name: "Open quotes" });
    expect(screen.queryByRole("region", { name: "Verify your workspace" })).toBeNull();
    /** No frame for the card that has nothing to show: one small request instead. */
    expect(container.querySelectorAll("iframe.jf-plugin-frame")).toHaveLength(2);
    expect(calls.some((call) => call.url.startsWith("/api/review/owner/summary?locale="))).toBe(true);
  });

  it("leaves out a card drawn from a page the viewer may not open", async () => {
    mockFetch({
      role: "editor",
      menu: [{ pluginId: "acme.review", id: "verify", label: "Verification", path: "/admin/plugins/acme.review/verify", roles: ["administrator"] }],
      panels: [
        { pluginId: "acme.review", id: "verify", title: "Verify your workspace", app: "verify", placement: "top" },
        { pluginId: "justflows.shop", id: "orders", title: "Orders", app: "orders" },
      ],
    });
    renderDashboard();
    await screen.findByRole("region", { name: "Orders" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Verify your workspace" })).toBeNull());
  });

  it("leaves out the number row when no plugin adds a card", async () => {
    mockFetch();
    const { container } = renderDashboard();
    await screen.findByRole("region", { name: "Needs your attention" });
    expect(container.querySelector(".jf-home__stats")).toBeNull();
  });

  it("does not show setup to an editor", async () => {
    mockFetch({ role: "editor", setup: OPEN_STEPS });
    renderDashboard();
    await screen.findByRole("region", { name: "Needs your attention" });
    expect(screen.queryByRole("region", { name: "Finish setting up your site" })).toBeNull();
  });

  it("hides setup, remembers it, and offers it back", async () => {
    const { calls } = mockFetch({ setup: OPEN_STEPS });
    renderDashboard();
    const user = userEvent.setup();
    const setup = await screen.findByRole("region", { name: "Finish setting up your site" });
    await user.click(within(setup).getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("region", { name: "Finish setting up your site" })).toBeNull();
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "PUT" && c.url === "/api/preferences/dashboard_welcome" && (c.body as { dismissed?: boolean }).dismissed === true),
      ).toBe(true),
    );
    await user.click(screen.getByRole("button", { name: "Show setup steps" }));
    expect(await screen.findByRole("region", { name: "Finish setting up your site" })).toBeInTheDocument();
  });

  it("keeps Home working when the preferences request fails (offline)", async () => {
    mockFetch({ preferencesFails: true, setup: OPEN_STEPS });
    renderDashboard();
    const user = userEvent.setup();
    const setup = await screen.findByRole("region", { name: "Finish setting up your site" });
    await user.click(within(setup).getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("region", { name: "Finish setting up your site" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show setup steps" })).toBeInTheDocument();
  });

  it("adds steps from active plugins, done when the plugin says so", async () => {
    mockFetch({
      setup: [{ id: "page", done: true, href: "/admin/content/new?type=page" }],
      pluginSteps: [
        { pluginId: "justflows.shop", id: "payments", label: { en: "Connect payments", nl: "Betalingen koppelen" }, href: "/admin/plugins/justflows.shop/settings/payments", statusUrl: "/api/shop/setup/payments" },
        { pluginId: "justflows.shop", id: "product", label: "Add your first product", href: "/admin/plugins/justflows.shop/products", statusUrl: "/api/shop/setup/product" },
      ],
      stepStatus: { "/api/shop/setup/payments": false, "/api/shop/setup/product": true },
    });
    renderDashboard();
    expect(await screen.findByRole("link", { name: "Start: Connect payments" })).toHaveAttribute("href", "/admin/plugins/justflows.shop/settings/payments");
    await waitFor(() => expect(screen.getByRole("progressbar", { name: "2 of 3 done" })).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Start: Add your first product" })).toBeNull();
  });

  it("adds the active theme's steps, which an administrator marks done", async () => {
    const { calls } = mockFetch({
      setup: [{ id: "page", done: true, href: "/admin/content/new?type=page" }],
      themeSteps: [{ themeId: "acme.zine", id: "menu", label: { en: "Set up your main menu" }, href: "/admin/menus", done: false }],
    });
    renderDashboard();
    expect(await screen.findByRole("link", { name: "Start: Set up your main menu" })).toHaveAttribute("href", "/admin/menus");
    expect(screen.getByRole("progressbar", { name: "1 of 2 done" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Mark as done: Set up your main menu" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url === "/api/dashboard/setup/theme-steps/menu" && (c.body as { done?: boolean }).done === true)).toBe(true));
    /** Every step done: the checklist goes away. */
    await waitFor(() => expect(screen.queryByRole("region", { name: "Finish setting up your site" })).toBeNull());
  });

  it("takes the first word of a name", () => {
    expect(firstName("Sam Kerr")).toBe("Sam");
    expect(firstName("  ")).toBe("");
    expect(firstName(undefined)).toBe("");
  });
});

describe("Home", () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lists the setup steps still open, with progress, for an administrator", async () => {
    mockFetch({
      setup: [
        { id: "identity", done: true, href: "/admin/themes/customize" },
        { id: "page", done: false, href: "/admin/content/new?type=page" },
        { id: "mfa", done: false, href: "/admin/settings/account" },
      ],
    });
    renderDashboard();
    expect(await screen.findByText("Finish setting up your site")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "1 of 3 done" })).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByRole("link", { name: "Start: Publish your first page" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Start: Add your logo" })).toBeNull();
  });

  it("hides the checklist once every step is done", async () => {
    mockFetch({ setup: [{ id: "page", done: true, href: "/admin/content/new?type=page" }] });
    renderDashboard();
    await screen.findByRole("region", { name: "Needs your attention" });
    expect(screen.queryByText("Finish setting up your site")).toBeNull();
  });

  it("shows waiting comments and recent drafts", async () => {
    mockFetch({
      pendingComments: 2,
      drafts: [{ id: "d1", type: "post", title: "Sourdough starter", status: "draft", updatedAt: new Date().toISOString() }],
    });
    renderDashboard();
    expect(await screen.findByText("2 comments waiting for approval")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Sourdough starter" })).toHaveAttribute("href", "/admin/content/d1");
    expect(screen.getByRole("link", { name: "All drafts" })).toHaveAttribute("href", "/admin/content?status=draft");
  });

  it("says when nothing needs attention", async () => {
    mockFetch();
    renderDashboard();
    expect(await screen.findByText("Nothing needs your attention right now.")).toBeInTheDocument();
  });
});

describe("Home when something fails", () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });
  afterEach(() => vi.unstubAllGlobals());

  it("does not call it all clear when a check could not be loaded, and tries again", async () => {
    const failing = new Set(["/api/comments"]);
    mockFetch({ failing, pendingComments: 3 });
    renderDashboard();
    const attention = await screen.findByRole("region", { name: "Needs your attention" });
    expect(await within(attention).findByRole("alert")).toHaveTextContent("Some checks could not be loaded");
    expect(within(attention).queryByText("Nothing needs your attention right now.")).toBeNull();
    failing.clear();
    await userEvent.setup().click(within(attention).getByRole("button", { name: "Try again" }));
    expect(await within(attention).findByText("3 comments waiting for approval")).toBeInTheDocument();
    expect(within(attention).queryByRole("alert")).toBeNull();
  });

  it("says the drafts could not be loaded instead of saying there are none", async () => {
    mockFetch({ failing: new Set(["/api/content?status=draft"]) });
    renderDashboard();
    const drafts = await screen.findByRole("region", { name: "Continue where you left off" });
    expect(await within(drafts).findByRole("alert")).toHaveTextContent("Your drafts could not be loaded.");
    expect(within(drafts).queryByText(/No drafts yet/)).toBeNull();
  });

  it("says the setup steps could not be loaded", async () => {
    mockFetch({ failing: new Set(["/api/dashboard/setup"]) });
    renderDashboard();
    const setup = await screen.findByRole("region", { name: "Finish setting up your site" });
    expect(await within(setup).findByRole("alert")).toHaveTextContent("The setup steps could not be loaded.");
  });

  it("keeps the rest of Home when every source fails", async () => {
    mockFetch({ failing: new Set(["/api/comments", "/api/content", "/api/dashboard/setup", "/api/plugins/dashboard-panels", "/api/security"]) });
    renderDashboard();
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThanOrEqual(3));
  });

  it(`shows at most ${MAX_HOME_CARDS} plugin cards however many plugins add them`, async () => {
    mockFetch({
      panels: Array.from({ length: 12 }, (_, i) => ({ pluginId: `acme.p${i}`, id: "card", title: `Card ${i}`, app: "card", size: i % 2 ? "wide" : "small" })),
    });
    const { container } = renderDashboard();
    await screen.findByRole("region", { name: "Card 0" });
    expect(container.querySelectorAll("iframe.jf-plugin-frame")).toHaveLength(MAX_HOME_CARDS);
  });
});

describe("News from Justflows", () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });
  afterEach(() => vi.unstubAllGlobals());

  const NEWS = [
    { id: "cloud", kind: "offer", title: { en: "Try Justflows Cloud", nl: "Probeer Justflows Cloud" }, text: "Hosting, backups and updates done for you.", link: "https://justflows.com/cloud", linkLabel: "See plans" },
    { id: "shop", kind: "release", title: "Shop 0.7 is out", text: "Gift cards and more.", link: "/admin/marketplace" },
  ];

  it("shows Justflows' items to the root site's administrator, with links that say where they go", async () => {
    mockFetch({ news: NEWS });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    expect(within(card).getByRole("heading", { name: "Try Justflows Cloud" })).toBeInTheDocument();
    expect(within(card).getByText("Offer")).toBeInTheDocument();
    const external = within(card).getByRole("link", { name: /See plans/ });
    expect(external).toHaveAttribute("href", "https://justflows.com/cloud");
    expect(external).toHaveAttribute("target", "_blank");
    expect(external).toHaveAttribute("rel", "noopener noreferrer");
    expect(external).toHaveTextContent("(opens in a new tab)");
    expect(within(card).getByRole("link", { name: /Read more: Shop 0.7 is out/ })).toHaveAttribute("href", "/admin/marketplace");
  });

  it("asks for news on a subsite too, where the server sends what is meant for it", async () => {
    const { calls } = mockFetch({ news: NEWS, installationRoot: false });
    renderDashboard();
    await screen.findByRole("region", { name: "From Justflows" });
    expect(calls.some((c) => c.url === "/api/dashboard/news")).toBe(true);
  });

  it("does not ask for news for an editor", async () => {
    const { calls } = mockFetch({ news: NEWS, role: "editor" });
    renderDashboard();
    await screen.findByRole("heading", { level: 1 });
    expect(calls.some((c) => c.url === "/api/dashboard/news")).toBe(false);
  });

  it("comes first on Home, above setup, attention and drafts", async () => {
    mockFetch({ news: NEWS });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    const attention = await screen.findByRole("region", { name: "Needs your attention" });
    expect(card.compareDocumentPosition(attention) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const header = document.querySelector(".jf-pagehead")!;
    expect(header.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.nextElementSibling?.contains(card)).toBe(true);
  });

  it("dismisses an item for this administrator", async () => {
    const { calls } = mockFetch({ news: NEWS });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    await userEvent.setup().click(within(card).getByRole("button", { name: "Dismiss: Shop 0.7 is out" }));
    expect(within(card).queryByRole("heading", { name: "Shop 0.7 is out" })).toBeNull();
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/dashboard/news/shop/dismiss")).toBe(true);
  });

  it("shows a cover image and opens the full post in the admin, drawn without HTML", async () => {
    const IMG = "https://api.justflows.com/v1/admin/news/media/0123456789abcdef0123456789abcdef.png";
    const rich = {
      id: "release",
      kind: "release",
      title: { en: "Justflows 1.1.0", nl: "Justflows 1.1.0 NL" },
      text: "A calmer admin.",
      image: { src: IMG, alt: { en: "The new Home" } },
      link: "/admin/settings/updates",
      linkLabel: "Update now",
      body: {
        en: [
          { type: "heading", level: 2, text: "What is new" },
          { type: "paragraph", content: [{ text: "One editor for " }, { text: "every", bold: true }, { text: " type. " }, { text: "Docs", href: "https://justflows.com/docs" }] },
          { type: "paragraph", content: [{ text: "<img src=x onerror=alert(1)>" }] },
          { type: "image", src: IMG, alt: "Screenshot", caption: "Home" },
          { type: "list", ordered: true, items: [[{ text: "Lighter" }], [{ text: "Faster" }]] },
          { type: "buttons", buttons: [{ label: "Marketplace", href: "/admin/marketplace", primary: false }] },
        ],
      },
    };
    mockFetch({ news: [rich] });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    const cover = within(card).getByRole("img", { name: "The new Home" });
    expect(cover).toHaveAttribute("src", IMG);
    expect(cover).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(within(card).queryByRole("link", { name: /Update now/ })).toBeNull();

    await userEvent.setup().click(within(card).getByRole("button", { name: "Read more: Justflows 1.1.0" }));
    const dialog = screen.getByRole("dialog", { name: "Justflows 1.1.0" });
    expect(within(dialog).getByRole("heading", { name: "What is new" })).toBeInTheDocument();
    expect(within(dialog).getByText("every").tagName).toBe("STRONG");
    expect(within(dialog).getByRole("link", { name: /Docs/ })).toHaveAttribute("target", "_blank");
    expect(within(dialog).getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "Screenshot" })).toHaveAttribute("referrerpolicy", "no-referrer");
    /** The card's cover waits until it is near the screen; images in an opened post load at once. */
    expect(cover).toHaveAttribute("loading", "lazy");
    expect(within(dialog).getByRole("img", { name: "Screenshot" })).toHaveAttribute("loading", "eager");
    expect(within(dialog).getByRole("img", { name: "The new Home" })).toHaveAttribute("loading", "eager");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
    expect(within(dialog).getByRole("link", { name: "Marketplace" })).toHaveAttribute("href", "/admin/marketplace");
    expect(within(dialog).getByRole("link", { name: "Update now" })).toHaveAttribute("href", "/admin/settings/updates");
    await expectNoCriticalAxe(document.body);

    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  const MANY = [
    { id: "one", kind: "news", title: "One", text: "First." },
    { id: "two", kind: "event", title: "Two", text: "Second.", body: { en: [{ type: "paragraph", content: [{ text: "Full post two." }] }] } },
    { id: "three", kind: "offer", title: "Three", text: "Third." },
    { id: "four", kind: "release", title: "Four", text: "Fourth." },
  ];

  it("lists all news with the dismissed ones marked, and shows one again", async () => {
    const { calls } = mockFetch({ news: MANY, newsDismissed: ["one"] });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    expect(within(card).queryByRole("heading", { name: "One" })).toBeNull();
    expect(within(card).getByRole("heading", { name: "Four" })).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(within(card).getByRole("button", { name: "All news" }));
    const dialog = await screen.findByRole("dialog", { name: "All news from Justflows" });
    await within(dialog).findByRole("heading", { name: "One" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(4);
    expect(within(dialog).getAllByText("Dismissed")).toHaveLength(1);

    await user.click(within(dialog).getByRole("button", { name: "Show again: One" }));
    expect(calls.some((c) => c.method === "POST" && c.url === "/api/dashboard/news/one/restore")).toBe(true);
    expect(within(dialog).queryByText("Dismissed")).toBeNull();
    /** Home asks again, so the item is back on the card. */
    await waitFor(() => expect(within(card.querySelector<HTMLElement>(".jf-news__list")!).getByRole("heading", { name: "One" })).toBeInTheDocument());
  });

  it("opens a post from All news, with a way back to the list", async () => {
    mockFetch({ news: MANY });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    const user = userEvent.setup();
    await user.click(within(card).getByRole("button", { name: "All news" }));
    const list = await screen.findByRole("dialog", { name: "All news from Justflows" });
    await user.click(await within(list).findByRole("button", { name: "Read more: Two" }));
    const post = screen.getByRole("dialog", { name: "Two" });
    expect(within(post).getByText("Full post two.")).toBeInTheDocument();
    await user.click(within(post).getByRole("button", { name: "Back to all news" }));
    expect(await screen.findByRole("dialog", { name: "All news from Justflows" })).toBeInTheDocument();
    await expectNoCriticalAxe(document.body);
  });

  it("moves the next item up after a dismiss, and keeps All news within reach when everything is dismissed", async () => {
    mockFetch({ news: MANY });
    renderDashboard();
    const card = await screen.findByRole("region", { name: "From Justflows" });
    const user = userEvent.setup();
    await user.click(within(card).getByRole("button", { name: "Dismiss: One" }));
    await within(card).findByRole("heading", { name: "Four" });

    for (const name of ["Two", "Three", "Four"]) await user.click(await screen.findByRole("button", { name: `Dismiss: ${name}` }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "From Justflows" })).toBeNull());
    await user.click(await screen.findByRole("button", { name: "Show news from Justflows" }));
    const dialog = await screen.findByRole("dialog", { name: "All news from Justflows" });
    await waitFor(() => expect(within(dialog).getAllByText("Dismissed")).toHaveLength(4));
  });

  it("is left out when there is nothing to show, and never asked for by an editor", async () => {
    const { calls } = mockFetch({ role: "editor", news: NEWS });
    renderDashboard();
    await screen.findByRole("region", { name: "Needs your attention" });
    expect(screen.queryByRole("region", { name: "From Justflows" })).toBeNull();
    expect(calls.some((c) => c.url === "/api/dashboard/news")).toBe(false);

    vi.unstubAllGlobals();
    mockFetch({ news: [] });
    renderDashboard();
    await screen.findAllByRole("region", { name: "Needs your attention" });
    expect(screen.queryByRole("region", { name: "From Justflows" })).toBeNull();
  });
});
