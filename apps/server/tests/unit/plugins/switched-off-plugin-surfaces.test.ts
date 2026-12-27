// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";
import { runWithTenant, type TenantRequestContext } from "../../../src/lib/tenancy/context.js";

/**
 * A plugin switched off or held for a site (`disabledPluginIds`) is refused
 * by its HTTP routes; its tools, blocks and mail transport must follow, while
 * the same plugin keeps working on a site where it is on.
 */
const loader = vi.hoisted(() => ({ routes: [] as unknown[] }));
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getPluginLoader: () => ({ httpRouter: { list: () => loader.routes } }),
}));

const { pluginRouteTools, publicPluginRouteTools } = await import("../../../src/lib/ai/tools/plugin-route-tools.js");
const { pluginBlockAdapter, getRuntimeBlockRegistry } = await import("../../../src/lib/rendering/runtime-blocks.js");
const { mailTransportOwner, registerMailTransport } = await import("../../../src/lib/email/mail-transports.js");
const { toPublicMailSettings } = await import("../../../src/lib/email/mail.js");
const { DEFAULT_MAIL_CONFIG } = await import("../../../src/lib/email/mail-config.js");

function site(siteId: string, disabled: string[]): TenantRequestContext {
  return {
    tenantId: "t1",
    siteId,
    hostname: `${siteId}.test`,
    userMode: "isolated",
    databaseMode: "current",
    rootSite: siteId === "site-a",
    activePluginIds: new Set(["acme.tools"]),
    disabledPluginIds: new Set(disabled),
  };
}
const siteA = site("site-a", []);
const siteB = site("site-b", ["acme.tools"]);

describe("plugin tools", () => {
  loader.routes = [
    {
      pluginId: "acme.tools",
      method: "GET",
      path: "/ext/acme/items",
      mcp: { name: "acme_items", description: "List items", capability: "content:read", public: true },
      handler: async () => ({ status: 200, body: { items: [] } }),
    },
  ];

  it("are not listed where the plugin is switched off, and still are where it is on", async () => {
    expect(runWithTenant(siteA, () => pluginRouteTools()).map((tool) => tool.name)).toEqual(["acme_items"]);
    expect(runWithTenant(siteB, () => pluginRouteTools())).toEqual([]);
    expect(await runWithTenant(siteB, () => publicPluginRouteTools())).toEqual([]);
  });

  it("cannot be called where the plugin is switched off", async () => {
    const [tool] = runWithTenant(siteA, () => pluginRouteTools());
    const outcome = await runWithTenant(siteB, () =>
      tool!.run({}, { principal: { id: "p", via: "mcp" } } as never),
    );
    expect(outcome).toMatchObject({ ok: false, status: 404 });
    const [publicTool] = await runWithTenant(siteA, () => publicPluginRouteTools());
    expect(await runWithTenant(siteB, () => publicTool!.run({}, { address: "1.2.3.4" }))).toMatchObject({ ok: false, status: 404 });
  });
});

describe("plugin blocks", () => {
  it("render nothing where their plugin is switched off", () => {
    pluginBlockAdapter().register({ type: "acme.tools.badge", render: () => "<b>badge</b>" } as never);
    const definition = getRuntimeBlockRegistry().get("acme.tools.badge") as unknown as { render: (...args: unknown[]) => string };
    expect(runWithTenant(siteA, () => definition.render({}, {}))).toBe("<b>badge</b>");
    expect(runWithTenant(siteB, () => definition.render({}, {}))).toBe("");
  });
});

describe("plugin mail transports", () => {
  it("name their plugin, and are not offered where it is switched off", () => {
    expect(mailTransportOwner("plugin:acme.tools.relay")).toBe("acme.tools");
    expect(mailTransportOwner("smtp")).toBeNull();
    const unregister = registerMailTransport("acme.tools", { id: "relay", label: "Relay", send: async () => ({ response: "ok" }) });
    try {
      const offered = (context: TenantRequestContext) =>
        runWithTenant(context, () => toPublicMailSettings(DEFAULT_MAIL_CONFIG).transports.map((transport) => transport.id));
      expect(offered(siteA)).toContain("plugin:acme.tools.relay");
      expect(offered(siteB)).not.toContain("plugin:acme.tools.relay");
    } finally {
      unregister();
    }
  });
});
