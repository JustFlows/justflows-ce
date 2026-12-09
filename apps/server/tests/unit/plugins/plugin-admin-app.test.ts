// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

const queriedSites: string[] = [];

vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async (_sql: string, params: unknown[] = []) => {
      queriedSites.push(String(params[0] ?? ""));
      return [];
    },
  }),
}));

import {
  clearPluginAdminAppCache,
  getPluginAdminRoutes,
  parseAdminAppSpec,
  safeAdminRel,
} from "../../../src/lib/plugins/plugin-admin-app.js";
import { routesForMenu, stampAdminAppUrls, type AdminMenuEntry } from "../../../src/lib/admin/admin-menu.js";

describe("safeAdminRel", () => {
  it("accepts relative build files with known extensions", () => {
    expect(safeAdminRel("index.html")).toBe("index.html");
    expect(safeAdminRel("assets/app.js")).toBe("assets/app.js");
    expect(safeAdminRel("assets/app-a1b2.css")).toBe("assets/app-a1b2.css");
    expect(safeAdminRel("fonts/inter.woff2")).toBe("fonts/inter.woff2");
    expect(safeAdminRel("icon.svg")).toBe("icon.svg");
  });

  it("rejects traversal, absolute paths and unknown extensions", () => {
    expect(safeAdminRel("../secret.html")).toBeNull();
    expect(safeAdminRel("a/../b.js")).toBeNull();
    expect(safeAdminRel("/etc/passwd")).toBeNull();
    expect(safeAdminRel("run.sh")).toBeNull();
    expect(safeAdminRel("app.wasm")).toBeNull();
    expect(safeAdminRel("noext")).toBeNull();
    expect(safeAdminRel(42)).toBeNull();
  });
});

describe("parseAdminAppSpec", () => {
  it("resolves relative route paths and defaults the dir to 'admin'", () => {
    const spec = parseAdminAppSpec(
      {
        routes: [
          { entry: "index.html", title: "Forms" },
          { path: "submissions", entry: "index.html" },
        ],
      },
      "acme.forms",
    );
    expect(spec).toEqual({
      dir: "admin",
      routes: [
        { path: "/admin/plugins/acme.forms", entry: "index.html", title: "Forms" },
        { path: "/admin/plugins/acme.forms/submissions", entry: "index.html", title: undefined },
      ],
    });
  });

  it("keeps locale files that are relative json paths", () => {
    expect(
      parseAdminAppSpec(
        {
          dir: "dist/admin",
          locales: { nl: "locales/nl.json", "nl-NL": "locales/nl.json", bad: "../secret.json", en: "locales/en.txt" },
          routes: [{ path: "tax", entry: "tax.html" }],
        },
        "acme.forms",
      )?.locales,
    ).toEqual({ nl: "locales/nl.json", "nl-NL": "locales/nl.json" });
  });

  it("honours an explicit relative dir", () => {
    expect(
      parseAdminAppSpec({ dir: "dist/admin", routes: [{ path: "x", entry: "x.html" }] }, "acme.forms"),
    ).toMatchObject({ dir: "dist/admin" });
  });

  it("drops bad routes and returns null when none survive", () => {
    expect(
      parseAdminAppSpec(
        {
          routes: [
            { path: "/admin/plugins/other.plugin/x", entry: "index.html" }, // outside namespace
            { path: "x", entry: "../evil.html" }, // traversal
            { path: "y", entry: "app.js" }, // not html
          ],
        },
        "acme.forms",
      ),
    ).toBeNull();
    expect(
      parseAdminAppSpec({ dir: "../up", routes: [{ path: "x", entry: "x.html" }] }, "acme.forms"),
    ).toBeNull();
    expect(parseAdminAppSpec({ routes: [] }, "acme.forms")).toBeNull();
    expect(parseAdminAppSpec(null, "acme.forms")).toBeNull();
  });

  it("dedupes repeated paths and caps at 40", () => {
    const spec = parseAdminAppSpec(
      {
        routes: [
          { path: "a", entry: "a.html" },
          { path: "a", entry: "b.html" },
        ],
      },
      "acme.forms",
    );
    expect(spec?.routes).toHaveLength(1);
    expect(spec?.routes[0]?.entry).toBe("a.html");

    const many = parseAdminAppSpec(
      { routes: Array.from({ length: 50 }, (_, i) => ({ path: `p${i}`, entry: "i.html" })) },
      "acme.forms",
    );
    expect(many?.routes.length).toBe(40);
  });
});

describe("stampAdminAppUrls", () => {
  const base: AdminMenuEntry = {
    pluginId: "acme.forms",
    id: "forms",
    label: "Forms",
    path: "/admin/plugins/acme.forms",
    icon: "✉",
    domain: "extensions",
  };

  it("attaches the entry URL and lets a route title override the label", () => {
    const [out] = stampAdminAppUrls(
      [base],
      [
        {
          pluginId: "acme.forms",
          path: "/admin/plugins/acme.forms",
          entryUrl: "/ext/acme.forms/admin/index.html",
          title: "Form builder",
        },
      ],
    );
    expect(out!.adminAppUrl).toBe("/ext/acme.forms/admin/index.html");
    expect(out!.label).toBe("Form builder");
  });

  it("leaves host-rendered plugin pages untouched", () => {
    const [out] = stampAdminAppUrls(
      [base],
      [
        {
          pluginId: "other.plugin",
          path: "/admin/plugins/acme.forms",
          entryUrl: "/ext/other.plugin/admin/index.html",
        },
      ],
    );
    expect(out!.adminAppUrl).toBeUndefined();
    expect(out).toBe(base);
  });

  it("is a no-op with no routes", () => {
    const items = [base];
    expect(stampAdminAppUrls(items, [])).toBe(items);
  });

  it("synthesizes a nav entry for an adminApp route the plugin did not list in adminMenu", () => {
    const out = stampAdminAppUrls(
      [],
      [
        {
          pluginId: "acme.reports",
          path: "/admin/reports",
          entryUrl: "/ext/acme.reports/admin/index.html",
          title: "Reports",
        },
      ],
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      pluginId: "acme.reports",
      id: "reports",
      label: "Reports",
      path: "/admin/reports",
      domain: "extensions",
      adminAppUrl: "/ext/acme.reports/admin/index.html",
    });
  });

  it("does not synthesize when an existing menu item already owns the path", () => {
    const out = stampAdminAppUrls(
      [base],
      [
        {
          pluginId: "acme.forms",
          path: "/admin/plugins/acme.forms",
          entryUrl: "/ext/acme.forms/admin/index.html",
        },
      ],
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.adminAppUrl).toBe("/ext/acme.forms/admin/index.html");
  });

  it("hides a synthesized sub-page under the plugin page it is nested in", () => {
    const parent: AdminMenuEntry = {
      pluginId: "acme.shop",
      id: "products",
      label: "Products",
      path: "/admin/plugins/acme.shop/products",
      icon: "📦",
      domain: "commerce",
    };
    const root: AdminMenuEntry = { ...parent, id: "shop", label: "Shop", path: "/admin/plugins/acme.shop" };
    const out = stampAdminAppUrls(
      [root, parent],
      [
        {
          pluginId: "acme.shop",
          path: "/admin/plugins/acme.shop/reports",
          entryUrl: "/ext/acme.shop/admin/reports.html",
        },
        {
          pluginId: "acme.shop",
          path: "/admin/plugins/acme.shop/products/bulk-edit",
          entryUrl: "/ext/acme.shop/admin/bulk-edit.html",
          title: "Bulk edit products",
        },
      ],
    );
    expect(out[2]).toMatchObject({ path: "/admin/plugins/acme.shop/reports", domain: "extensions" });
    expect(out[2]?.listed).toBeUndefined();
    expect(out[3]).toMatchObject({
      path: "/admin/plugins/acme.shop/products/bulk-edit",
      icon: "📦",
      domain: "commerce",
      listed: false,
      adminAppUrl: "/ext/acme.shop/admin/bulk-edit.html",
    });
  });
});

describe("getPluginAdminRoutes", () => {
  it("loads each site's active plugins instead of reusing another site's menu", async () => {
    clearPluginAdminAppCache();
    queriedSites.length = 0;
    await getPluginAdminRoutes("site-root");
    await getPluginAdminRoutes("site-other");
    await getPluginAdminRoutes("site-root");
    expect(queriedSites).toEqual(["site-root", "site-other"]);
  });
});

describe("routesForMenu", () => {
  const route = (pluginId: string, leaf: string) => ({
    pluginId,
    path: `/admin/plugins/${pluginId}/${leaf}`,
    entryUrl: `/ext/${pluginId}/admin/index.html`,
  });
  const menu = [{ pluginId: "acme.shop", path: "/admin/plugins/acme.shop/orders" }];
  const routes = [route("acme.shop", "orders"), route("acme.shop", "returns"), route("acme.forms", "inbox")];

  it("keeps every route when no plugin is held", () => {
    expect(routesForMenu(routes, menu, new Set())).toBe(routes);
  });

  it("gives a held plugin no sidebar entries for the pages its admin.menu hook would add", () => {
    const kept = routesForMenu(routes, menu, new Set(["acme.shop"]));
    expect(kept.map((entry) => entry.path)).toEqual(["/admin/plugins/acme.shop/orders", "/admin/plugins/acme.forms/inbox"]);
    const nav = stampAdminAppUrls(menu.map((item) => ({ ...item, id: "orders", label: "Orders", icon: "", domain: "commerce" })), kept);
    expect(nav.map((item) => item.path)).toEqual(["/admin/plugins/acme.shop/orders", "/admin/plugins/acme.forms/inbox"]);
  });
});
