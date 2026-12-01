// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { dashboardPanelsFromManifest } from "../../../src/lib/admin/dashboard-panels.js";
import { actionsFromManifest } from "../../../src/lib/admin/admin-menu.js";

const panel = { id: "today", title: { en: "Today", nl: "Vandaag" }, app: "dashboard", size: "wide" };

describe("dashboardPanelsFromManifest", () => {
  it("keeps valid Home cards with the plugin's catalogs", () => {
    expect(
      dashboardPanelsFromManifest(
        { permissions: ["admin:extend"], dashboardPanels: [panel], adminApp: { locales: { en: "locales/en.json" } } },
        "justflows.shop",
      ),
    ).toEqual([{ ...panel, pluginId: "justflows.shop", catalogs: { en: "/ext/justflows.shop/admin/locales/en.json" } }]);
  });

  it("adds nothing without admin:extend and drops invalid or extra cards", () => {
    expect(dashboardPanelsFromManifest({ permissions: [], dashboardPanels: [panel] }, "justflows.shop")).toEqual([]);
    const cards = [{ ...panel, app: "../platform" }, ...Array.from({ length: 4 }, (_, i) => ({ ...panel, id: `p${i}` }))];
    const kept = dashboardPanelsFromManifest({ permissions: ["admin:extend"], dashboardPanels: cards }, "justflows.shop");
    expect(kept.map((card) => card.id)).toEqual(["p0", "p1"]);
  });
});

describe("actionsFromManifest", () => {
  const manifest = (adminActions: unknown[]) => ({ permissions: ["admin:extend"], adminActions });

  it("keeps actions inside the plugin's admin namespace, relative or already resolved", () => {
    expect(
      actionsFromManifest(
        manifest([
          { id: "add-product", label: "Add a product", path: "products/new", icon: "bag", keywords: ["item", " sku "] },
          { id: "orders", label: { en: "Orders" }, path: "/admin/plugins/justflows.shop/orders" },
        ]),
        "justflows.shop",
      ),
    ).toEqual([
      { pluginId: "justflows.shop", id: "add-product", label: "Add a product", path: "/admin/plugins/justflows.shop/products/new", icon: "bag", keywords: ["item", "sku"] },
      { pluginId: "justflows.shop", id: "orders", label: { en: "Orders" }, path: "/admin/plugins/justflows.shop/orders" },
    ]);
  });

  it("drops actions that point outside the plugin, repeat an id, or lack a label", () => {
    const kept = actionsFromManifest(
      manifest([
        { id: "users", label: "Users", path: "/admin/users" },
        { id: "other", label: "Other", path: "/admin/plugins/justflows.forms" },
        { id: "up", label: "Up", path: "../settings" },
        { id: "nolabel", path: "orders" },
        { id: "ok", label: "OK" },
        { id: "ok", label: "Again" },
      ]),
      "justflows.shop",
    );
    expect(kept.map((action) => action.id)).toEqual(["ok"]);
  });

  it("adds nothing without admin:extend", () => {
    expect(actionsFromManifest({ permissions: [], adminActions: [{ id: "a", label: "A" }] }, "justflows.shop")).toEqual([]);
  });
});
