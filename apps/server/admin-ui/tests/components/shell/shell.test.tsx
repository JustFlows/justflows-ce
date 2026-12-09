// SPDX-License-Identifier: MIT
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_NAV_DOMAINS } from "../../../src/config/admin-nav";
import { ShellSidebar } from "../../../src/components/shell/ShellSidebar";
import { ShellTopBar } from "../../../src/components/shell/ShellTopBar";
import { SettingsFrame } from "../../../src/components/shell/SettingsFrame";
import { useFocusFieldFromHash } from "../../../src/lib/use-focus-from-hash";
import { initialsOf, UserMenu } from "../../../src/components/shell/UserMenu";
import { badgeText } from "../../../src/components/shell/usePluginBadges";
import { SessionProvider } from "../../../src/components/SessionProvider";
import { MenuButton } from "../../../src/components/ui/MenuButton";
import { expectNoCriticalAxe } from "../../helpers/a11y";
import { render } from "../../helpers/render";

/** Plugin setting labels the menu provider would hold; a test fills it. */
const pluginSettings: Array<{ pluginId: string; pluginName: string; key: string; label: string }> = vi.hoisted(() => []);

vi.mock("../../../src/components/PluginMenuProvider", () => ({
  useContentTypeMenu: () => [
    { slug: "page", label: "Page", settings: { pluralLabel: "Pages" } },
    { slug: "post", label: "Post", settings: { pluralLabel: "Posts" } },
    { slug: "product", label: "Product" },
  ],
  usePluginSettings: () => pluginSettings,
  usePluginMenuItems: () => [
    { pluginId: "justflows.shop", id: "products", label: "Products", path: "/admin/plugins/justflows.shop/products", icon: "bag", domain: "plugin", contentType: "product" },
  ],
}));

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body =
        url === "/api/content/counts"
          ? { counts: { post: 8, product: 29 } }
          : url.startsWith("/api/comments")
            ? { comments: [], total: 2 }
            : url.split("?")[0] === "/api/shop/orders/new-count"
              ? { count: 3, label: "3 new" }
              : url.split("?")[0] === "/api/forms/inbox/count"
                ? { count: 0 }
                : url.split("?")[0] === "/api/kyc/owner/menu"
                  ? { visible: true }
                  : url.split("?")[0] === "/api/review/owner/menu"
                    ? { visible: false }
          : url === "/api/auth/me"
            ? { id: "u1", email: "sam.kerr@bakery.test", role: "administrator" }
            : { siteTitle: "Northside Bakery" };
      return { ok: true, status: 200, json: async () => body } as Response;
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function Location() {
  const location = useLocation();
  return <output data-testid="at">{location.pathname + location.search}</output>;
}

describe("ShellSidebar", () => {
  it("lists only where people work, grouped as Content, Site and Plugins, with Settings at the bottom", async () => {
    const shop = { key: "plugin.justflows.shop.section", label: "Shop", slug: "plugin:justflows.shop", icon: "bag", items: [{ key: "x", label: "Products", to: "/admin/plugins/justflows.shop/products", icon: "bag" }] };
    const domains = [...ADMIN_NAV_DOMAINS.filter((domain) => domain.slug !== "platform"), shop].map((domain) => ({
      ...domain,
      items: domain.items.filter((item) => !item.developer),
    }));
    const { container } = render(
      <MemoryRouter initialEntries={["/admin/content?type=post"]}>
        <ShellSidebar domains={domains} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    const content = screen.getByRole("group", { name: "Content" });
    expect(within(content).getByRole("link", { name: "Posts" })).toHaveAttribute("aria-current", "page");
    expect(within(content).getByRole("link", { name: "Pages" })).toBeInTheDocument();
    /** A type a plugin lists itself is still under Content, linked to the plugin's list. */
    expect(within(content).getByRole("link", { name: "Product" })).toHaveAttribute("href", "/admin/plugins/justflows.shop/products");
    expect(within(screen.getByRole("group", { name: "Site" })).getByRole("link", { name: "Design" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Site" })).getByRole("link", { name: "Users" })).toHaveAttribute("href", "/admin/users");
    const plugins = screen.getByRole("group", { name: "Plugins" });
    expect(within(plugins).getByRole("link", { name: "Shop" })).toBeInTheDocument();
    expect(within(plugins).getByRole("link", { name: "Get plugins" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    /** Security, system and tools pages are not menu items any more. */
    expect(screen.queryByRole("link", { name: /Security|Webhooks|Redirects|Diagnostics/ })).toBeNull();
    expect(await screen.findByText("Northside Bakery")).toBeInTheDocument();
    await expectNoCriticalAxe(container);
  });

  it("marks Users under Site, not Settings too, on the users list, and leaves it out without access", () => {
    const users = ADMIN_NAV_DOMAINS.find((domain) => domain.slug === "users")!;
    const people = ADMIN_NAV_DOMAINS.find((domain) => domain.slug === "people")!;
    const { unmount } = render(
      <MemoryRouter initialEntries={["/admin/users"]}>
        <ShellSidebar domains={[users, people]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(within(screen.getByRole("group", { name: "Site" })).getByRole("link", { name: "Users" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
    unmount();
    /** Your own account is not the users list: Settings stays the place you are. */
    const { unmount: unmountMe } = render(
      <MemoryRouter initialEntries={["/admin/settings/account"]}>
        <ShellSidebar domains={[users, people]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Users" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    unmountMe();
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={[users]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: "Users" })).toBeNull();
  });

  it("marks a plugin's content type under Content, not the plugin too, on its list", () => {
    const shop = { key: "plugin.justflows.shop.section", label: "Shop", slug: "plugin:justflows.shop", icon: "bag", items: [{ key: "x", label: "Products", to: "/admin/plugins/justflows.shop/products", icon: "bag" }] };
    render(
      <MemoryRouter initialEntries={["/admin/plugins/justflows.shop/products"]}>
        <ShellSidebar domains={[ADMIN_NAV_DOMAINS[0]!, shop]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(within(screen.getByRole("group", { name: "Content" })).getByRole("link", { name: "Product" })).toHaveAttribute("aria-current", "page");
    expect(within(screen.getByRole("group", { name: "Plugins" })).getByRole("link", { name: "Shop" })).not.toHaveAttribute("aria-current");
  });

  it("shows how many entries each content type holds, 0 for an empty one", async () => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={[ADMIN_NAV_DOMAINS[0]!]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    const content = screen.getByRole("group", { name: "Content" });
    expect(await within(content).findByRole("link", { name: "Posts, 8" })).toBeInTheDocument();
    expect(within(content).getByRole("link", { name: "Product, 29" })).toBeInTheDocument();
    expect(within(content).getByRole("link", { name: "Pages, 0" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/content/counts", expect.anything());
  });

  it("marks Comments with a dot when comments wait for approval", async () => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={[ADMIN_NAV_DOMAINS[0]!]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    const comments = await screen.findByRole("link", { name: "Comments, 2 waiting" });
    expect(comments.querySelector(".jf-nav__dot")).toHaveAttribute("title", "2 waiting");
    expect(fetch).toHaveBeenCalledWith("/api/comments?status=pending&limit=1", expect.anything());
  });

  it("does not ask about comments without access to them", () => {
    const content = { ...ADMIN_NAV_DOMAINS[0]!, items: ADMIN_NAV_DOMAINS[0]!.items.filter((item) => item.to !== "/admin/comments") };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={[content]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(fetch).not.toHaveBeenCalledWith("/api/comments?status=pending&limit=1", expect.anything());
  });

  it("shows each plugin's own badge on its row, and none at 0", async () => {
    const shop = {
      key: "plugin.justflows.shop.section",
      label: "Shop",
      slug: "plugin:justflows.shop",
      icon: "bag",
      items: [{ key: "x", label: "Orders", to: "/admin/plugins/justflows.shop/orders", icon: "bag", badgeUrl: "/api/shop/orders/new-count" }],
    };
    const extensions = ADMIN_NAV_DOMAINS.find((domain) => domain.slug === "extensions")!;
    const forms = { key: "f", label: "Forms", to: "/admin/plugins/justflows.forms", icon: "mail", badgeUrl: "/api/forms/inbox/count" };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={[shop, { ...extensions, items: [forms, ...extensions.items] }]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("link", { name: "Shop, 3 new" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Forms" })).toBeInTheDocument();
    /** The admin language goes along, so the plugin can answer in it. */
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/forms\/inbox\/count\?locale=[a-z]/), expect.anything());
  });

  it("lists a page with a visibility route only once the plugin says it is visible", async () => {
    const extensions = ADMIN_NAV_DOMAINS.find((domain) => domain.slug === "extensions")!;
    const verify = { key: "v", label: "Verification", to: "/admin/plugins/justflows.kyc/verify", icon: "shield", visibilityUrl: "/api/kyc/owner/menu" };
    const review = { key: "r", label: "Review", to: "/admin/plugins/acme.review/verify", icon: "shield", visibilityUrl: "/api/review/owner/menu" };
    const section = {
      key: "plugin.acme.review.section",
      label: "Review section",
      slug: "plugin:acme.review",
      icon: "shield",
      items: [{ ...review, key: "rs" }],
    };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={[section, { ...extensions, items: [verify, review, ...extensions.items] }]} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("link", { name: "Verification" })).toBeInTheDocument();
    /** `{ visible: false }` keeps the row out, and a section with no listed rows is left out too. */
    expect(screen.queryByRole("link", { name: "Review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Review section" })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/kyc\/owner\/menu\?locale=[a-z]/), expect.anything());
  });

  it("lists plugin pages before Manage plugins and Get plugins", () => {
    const extensions = ADMIN_NAV_DOMAINS.find((domain) => domain.slug === "extensions")!;
    const forms = { key: "plugin.justflows.forms.forms", label: "Forms", to: "/admin/plugins/justflows.forms", icon: "mail" };
    const domains = [{ ...extensions, items: [extensions.items[0]!, forms, ...extensions.items.slice(1)] }];
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={domains} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    const names = within(screen.getByRole("group", { name: "Plugins" }))
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names).toEqual(["Forms", "Manage plugins", "Get plugins"]);
  });

  it("collapses to icons and remembers it; the open-on-hover menu shows the real labels, so icons need no tooltips", async () => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellSidebar domains={ADMIN_NAV_DOMAINS.filter((domain) => domain.slug === "appearance")} open={false} onLogout={vi.fn()} version="1.0.1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Design" })).not.toHaveAttribute("title");
    fireEvent.click(screen.getByRole("button", { name: "Collapse menu" }));
    expect(document.documentElement.dataset.jfNav).toBe("collapsed");
    expect(document.cookie).toContain("jf_admin_nav=collapsed");
    expect(await screen.findByRole("link", { name: "Design" })).not.toHaveAttribute("title");
    fireEvent.click(screen.getByRole("button", { name: "Expand menu" }));
    expect(document.documentElement.dataset.jfNav).toBeUndefined();
    expect(document.cookie).not.toContain("jf_admin_nav=collapsed");
  });
});

describe("ShellTopBar", () => {
  it("has search, View site and a Create menu for each content type", () => {
    const onSearch = vi.fn();
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <ShellTopBar onSearch={onSearch} onOpenNav={vi.fn()} navOpen={false} shortcut="⌘K" />
        <Location />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Search or ask anything/ }));
    expect(onSearch).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "View site" })).toHaveAttribute("href", "/");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New Post" }));
    expect(screen.getByTestId("at")).toHaveTextContent("/admin/content/new?type=post");
  });
});

describe("SettingsFrame", () => {
  const sections = ADMIN_NAV_DOMAINS.filter((domain) => domain.group === "settings");
  /** As Developer mode off shows them: technical pages left out. */
  const ownerSections = sections.map((section) => ({ ...section, items: section.items.filter((item) => !item.developer) }));

  function renderFrame(at: string, list = sections) {
    return render(
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="*" element={<SettingsFrame sections={list}><input id="jf-site-name" aria-label="Site Title" /></SettingsFrame>} />
        </Routes>
        <Location />
      </MemoryRouter>,
    );
  }

  it("lists the groups, opens the current one, and keeps Developer apart", async () => {
    const { container } = renderFrame("/admin/settings/security/sign-in");
    const nav = screen.getByRole("navigation", { name: "Settings" });
    const groups = within(nav).getAllByRole("link").map((link) => link.textContent);
    expect(groups.slice(0, 6)).toEqual(["General", "Domains & addresses", "Languages", "Emails", "People & roles", "Security"]);
    /** The open group shows its pages; others stay closed. */
    expect(within(nav).getByRole("link", { name: "Sign-in" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).queryByRole("link", { name: "Data requests" })).toBeNull();
    expect(within(nav).getByRole("group", { name: "Developer" })).toBeInTheDocument();
    await expectNoCriticalAxe(container);
  });

  it("on phones, opens the menu from All settings and shuts it on the next page", async () => {
    renderFrame("/admin/settings");
    const toggle = screen.getByRole("button", { name: "All settings" });
    const menu = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(menu).not.toHaveAttribute("data-open");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(menu).toHaveAttribute("data-open", "true");
    fireEvent.click(within(menu).getByRole("link", { name: "Languages" }));
    await waitFor(() => expect(screen.getByTestId("at")).toHaveTextContent("/admin/settings/languages"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("has no Developer group when Developer mode is off", () => {
    renderFrame("/admin/settings", ownerSections);
    expect(screen.queryByRole("group", { name: "Developer" })).toBeNull();
  });

  it("finds a setting by what it does and opens it at its field", async () => {
    renderFrame("/admin/settings/security");
    const search = screen.getByRole("searchbox", { name: "Search settings…" });
    fireEvent.change(search, { target: { value: "two-step" } });
    expect(screen.getByText("1 result for “two-step”")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Security › Sign-in\s*Required second factor/ })).toHaveAttribute("href", "/admin/settings/security/sign-in");
    fireEvent.change(search, { target: { value: "favicon" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("at")).toHaveTextContent("/admin/settings"));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Site Title" }).id).toBe("jf-site-name"));
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText(/No setting matches/)).toHaveTextContent("zzz");
  });

  it("finds pages by name and leaves out Developer-mode settings when it is off", () => {
    renderFrame("/admin/settings", ownerSections);
    const search = screen.getByRole("searchbox", { name: "Search settings…" });
    fireEvent.change(search, { target: { value: "redir" } });
    expect(screen.getByRole("link", { name: /Redirects/ })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "webhook" } });
    expect(screen.getByText(/No setting matches/)).toBeInTheDocument();
  });

  it("finds an active plugin's setting by its label and opens the plugin's Settings at that field", () => {
    pluginSettings.splice(0, pluginSettings.length, { pluginId: "justflows.shop", pluginName: "Shop", key: "reviews", label: "Product reviews" });
    renderFrame("/admin/settings");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings…" }), { target: { value: "reviews" } });
    expect(screen.getByRole("link", { name: /Plugins › Shop\s*Product reviews/ })).toHaveAttribute("href", "/admin/plugins/justflows.shop/settings#jf-ps-reviews");
    pluginSettings.splice(0);
  });
});

describe("collapsing menus", () => {
  afterEach(() => {
    delete document.documentElement.dataset.jfNav;
    delete document.documentElement.dataset.jfSettingsNav;
    document.cookie = "jf_admin_nav=; Max-Age=0; Path=/";
    document.cookie = "jf_admin_settings_nav=; Max-Age=0; Path=/";
  });

  it("collapses the Settings menu on its own, remembered apart from the main sidebar", async () => {
    const sections = ADMIN_NAV_DOMAINS.filter((domain) => domain.group === "settings");
    render(
      <MemoryRouter initialEntries={["/admin/settings/security"]}>
        <SettingsFrame sections={sections}>
          <p>Page</p>
        </SettingsFrame>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Collapse settings menu" }));
    expect(document.documentElement.dataset.jfSettingsNav).toBe("collapsed");
    expect(document.documentElement.dataset.jfNav).toBeUndefined();
    expect(document.cookie).toContain("jf_admin_settings_nav=collapsed");
    expect(document.cookie).not.toContain("jf_admin_nav=collapsed");
    /** No per-icon tooltips: pointing at the column opens it with its labels. */
    expect(await screen.findByRole("link", { name: "Security" })).not.toHaveAttribute("title");
    fireEvent.click(screen.getByRole("button", { name: "Expand settings menu" }));
    expect(document.documentElement.dataset.jfSettingsNav).toBeUndefined();
    expect(screen.getByRole("link", { name: "Security" })).not.toHaveAttribute("title");
  });
});

describe("useFocusFieldFromHash", () => {
  function Page() {
    useFocusFieldFromHash();
    return <input id="jf-site-name" aria-label="Site Title" />;
  }

  it("focuses the field a link points at", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/settings#jf-site-name"]}>
        <Page />
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.activeElement?.id).toBe("jf-site-name"));
  });
});

describe("shared pieces", () => {
  it("the account menu offers help links that open in a new tab", async () => {
    render(
      <MemoryRouter>
        <SessionProvider>
          <UserMenu onLogout={vi.fn()} version="1.0.1" />
        </SessionProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    const help = screen.getByRole("group", { name: "Help" });
    const docs = within(help).getByRole("link", { name: /Documentation/ });
    expect(docs).toHaveAttribute("href", "https://justflows.com/documentation");
    expect(docs).toHaveAttribute("target", "_blank");
    expect(docs).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(within(help).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Documentation (opens in a new tab)",
      "Roadmap (opens in a new tab)",
      "Community (opens in a new tab)",
    ]);
  });

  it("turns a badge answer into its text", () => {
    expect(badgeText({ count: 3, label: "3 new" })).toBe("3 new");
    expect(badgeText({ count: 12 })).toBe("12");
    expect(badgeText({ count: 0, label: "none" })).toBeNull();
    expect(badgeText({ count: 2, label: "a label far too long for a menu row" })).toBe("2");
    expect(badgeText({ count: "5" })).toBeNull();
    expect(badgeText(null)).toBeNull();
  });

  it("makes avatar initials from an email", () => {
    expect(initialsOf("sam.kerr@bakery.test")).toBe("SK");
    expect(initialsOf("dirk@example.com")).toBe("DI");
  });

  it("MenuButton opens with the arrow key and closes on Escape, returning focus", async () => {
    const onSelect = vi.fn();
    render(<MenuButton label="Create" menuLabel="Create something new" actions={[{ id: "a", label: "New page", onSelect }]} />);
    const button = screen.getByRole("button", { name: "Create" });
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const item = await screen.findByRole("menuitem", { name: "New page" });
    await waitFor(() => expect(item).toHaveFocus());
    fireEvent.keyDown(item, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
  });
});

describe("collapsed menu opens on hover", () => {
  it("styles the shut bar only while it is neither pointed at nor focused, and opens it over the page", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const file = ["admin-ui/src/styles/admin.css", "src/styles/admin.css"].map((rel) => path.resolve(process.cwd(), rel)).find((candidate) => fs.existsSync(candidate))!;
    const css = fs.readFileSync(file, "utf8");
    /** Open: full width, same place in the layout (negative margin), above the page. */
    expect(css).toContain('html[data-jf-nav="collapsed"] .jf-sidebar:is(:hover, :focus-within) {');
    expect(css).toMatch(/margin-inline-end: calc\(var\(--jf-sidebar-w\) - var\(--jf-sidebar-open-w, 244px\)\)/);
    /** Shut: the label-hiding rules apply only without hover or focus. */
    expect(css).toContain('.jf-sidebar:not(:hover):not(:focus-within) :is(.jf-nav__label');
    expect(css).not.toMatch(/html\[data-jf-nav="collapsed"\] :is\(\.jf-nav__label/);
  });
});

describe("collapsed Settings menu opens on hover", () => {
  afterEach(() => {
    delete document.documentElement.dataset.jfSettingsNav;
  });

  it("styles the shut column only while it is neither pointed at nor focused", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const file = ["admin-ui/src/styles/admin.css", "src/styles/admin.css"].map((rel) => path.resolve(process.cwd(), rel)).find((candidate) => fs.existsSync(candidate))!;
    const css = fs.readFileSync(file, "utf8");
    expect(css).toContain('html[data-jf-settings-nav="collapsed"] .jf-settings__nav:is(:hover, :focus-within) {');
    expect(css).toContain('.jf-settings__nav:not(:hover):not(:focus-within) :is(.jf-settings__title, .jf-settings__search');
  });

  it("clears a search when the collapsed menu shuts, and keeps it while focus stays inside", () => {
    document.documentElement.dataset.jfSettingsNav = "collapsed";
    const sections = ADMIN_NAV_DOMAINS.filter((domain) => domain.group === "settings");
    render(
      <MemoryRouter initialEntries={["/admin/settings"]}>
        <SettingsFrame sections={sections}>
          <button type="button">Page</button>
        </SettingsFrame>
      </MemoryRouter>,
    );
    const search = screen.getByRole("searchbox", { name: "Search settings…" });
    const nav = search.closest("aside")!;
    search.focus();
    fireEvent.change(search, { target: { value: "favicon" } });
    fireEvent.mouseLeave(nav);
    expect(search).toHaveValue("favicon");
    fireEvent.blur(search, { relatedTarget: screen.getByRole("button", { name: "Page" }) });
    expect(search).toHaveValue("");
  });
});
