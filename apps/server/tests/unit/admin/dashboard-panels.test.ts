// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { dashboardPanelsFromManifest } from "../../../src/lib/admin/dashboard-panels.js";
import { actionsFromManifest, listSettingsForSearch, pluginRouteUrl, settingsFromManifest, setupStepsFromManifest } from "../../../src/lib/admin/admin-menu.js";

vi.mock("../../../src/lib/admin/app-panels.js", async (original) => ({
  ...(await original<typeof import("../../../src/lib/admin/app-panels.js")>()),
  listFromActiveManifests: async (_siteId: string, read: (manifest: Record<string, unknown>, pluginId: string) => unknown[]) =>
    read({ name: "Shop", settingsSchema: { reviews: { type: "boolean", label: "Product reviews" } } }, "justflows.shop"),
}));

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

  it("points a card's visibility route at the plugin's API namespace", () => {
    const [card] = dashboardPanelsFromManifest(
      { permissions: ["admin:extend"], apiNamespace: "kyc", dashboardPanels: [{ ...panel, visibility: "owner/summary" }] },
      "justflows.kyc",
    );
    expect(card?.visibilityUrl).toBe("/api/kyc/owner/summary");
    const [bad] = dashboardPanelsFromManifest({ permissions: ["admin:extend"], dashboardPanels: [{ ...panel, visibility: "../users" }] }, "justflows.kyc");
    expect(bad).toBeUndefined();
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

describe("settingsFromManifest", () => {
  it("sends each setting's label and description, never its default or options", () => {
    const entries = settingsFromManifest(
      {
        name: "Shop",
        settingsSchema: {
          reviews: { type: "boolean", label: "Product reviews", description: "Let customers review products.", default: true },
          apiSecret: { type: "string", label: "  ", default: "s3cret" },
          "bad key!": { type: "string", label: "Bad" },
        },
      },
      "justflows.shop",
    );
    expect(entries).toEqual([
      { pluginId: "justflows.shop", pluginName: "Shop", key: "reviews", label: "Product reviews", description: "Let customers review products." },
    ]);
    expect(JSON.stringify(entries)).not.toContain("s3cret");
  });

  it("falls back to the plugin id and ignores a missing schema", () => {
    expect(settingsFromManifest({ settingsSchema: { mode: { label: "Mode" } } }, "acme.forms")[0]?.pluginName).toBe("acme.forms");
    expect(settingsFromManifest({}, "acme.forms")).toEqual([]);
  });
});

describe("listSettingsForSearch", () => {
  it("gives administrators the setting labels and everyone else none", async () => {
    expect((await listSettingsForSearch("site-1", "administrator")).map((entry) => entry.label)).toEqual(["Product reviews"]);
    expect(await listSettingsForSearch("site-1", "editor")).toEqual([]);
  });
});

describe("setupStepsFromManifest", () => {
  const step = { id: "payments", label: { en: "Connect payments", nl: "Betalingen koppelen" }, path: "settings/payments", status: "setup/payments" };

  it("keeps a step with its page and status route under the plugin's own API", () => {
    expect(setupStepsFromManifest({ permissions: ["admin:extend"], apiNamespace: "shop", setupSteps: [step] }, "justflows.shop")).toEqual([
      {
        pluginId: "justflows.shop",
        id: "payments",
        label: step.label,
        href: "/admin/plugins/justflows.shop/settings/payments",
        statusUrl: "/api/shop/setup/payments",
      },
    ]);
  });

  it("adds nothing without admin:extend, and drops bad routes, duplicates and extras", () => {
    expect(setupStepsFromManifest({ permissions: [], setupSteps: [step] }, "justflows.shop")).toEqual([]);
    const steps = [
      { ...step, status: "/api/users" },
      { ...step, id: "a" },
      { ...step, id: "a" },
      { ...step, id: "b" },
      { ...step, id: "c" },
    ];
    const kept = setupStepsFromManifest({ permissions: ["admin:extend"], setupSteps: steps }, "acme.forms");
    /** Only the first three declared count, as the SDK allows three: the bad route and the duplicate use two of them. */
    expect(kept.map((entry) => entry.id)).toEqual(["a"]);
    expect(kept[0]?.statusUrl).toBe("/ext/acme.forms/setup/payments");
  });

  it("builds plugin route URLs only from plain relative paths", () => {
    expect(pluginRouteUrl("acme.x", "acme", "a/b-c")).toBe("/api/acme/a/b-c");
    expect(pluginRouteUrl("acme.x", undefined, "../users")).toBeNull();
    expect(pluginRouteUrl("acme.x", "users", "count")).toBe("/ext/acme.x/count");
  });
});
