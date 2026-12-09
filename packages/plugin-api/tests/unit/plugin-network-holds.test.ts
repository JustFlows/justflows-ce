import { describe, expect, it } from "vitest";
import { App, type AppConfig } from "@justflows/core";
import type { PluginContext, PluginHoldsApi, PluginModule } from "@justflows/sdk";
import { normalizePluginHttpRouteOptions } from "../../src/http-router.js";
import { PluginLoader } from "../../src/loader.js";

const CONFIG = { env: "test", url: "http://localhost:3000", logLevel: "error" } as unknown as AppConfig;

function plugin(id: string, permissions: string[], activate: (ctx: PluginContext) => void): PluginModule {
  return {
    manifest: { id, name: id, version: "1.0.0", license: "GPL-2.0-or-later", permissions, main: "index.js" } as PluginModule["manifest"],
    activate,
    deleteData: async () => undefined,
  };
}

const HOLDS: PluginHoldsApi = {
  list: async () => [],
  set: async () => { throw new Error("unused"); },
  clear: async () => false,
  workspacesUsing: async () => [],
};

async function contextFor(permissions: string[], activate: (ctx: PluginContext) => void = () => undefined) {
  const loader = new PluginLoader(new App(CONFIG), {
    holdsFactory: () => HOLDS,
    auditFactory: () => ({ log: async () => undefined }),
  });
  let seen: PluginContext | undefined;
  let failure: unknown;
  loader.register(plugin("justflows.review", permissions, (ctx) => {
    seen = ctx;
    try {
      activate(ctx);
    } catch (error) {
      failure = error;
    }
  }));
  await loader.activate("justflows.review", "site-1");
  return { ctx: seen!, failure, loader };
}

describe("network route option", () => {
  it("is normalized and cannot be offered to agents", () => {
    expect(normalizePluginHttpRouteOptions("justflows.review", { network: true })).toEqual({ network: true });
    expect(() => normalizePluginHttpRouteOptions("justflows.review", { network: false as unknown as true })).toThrow(/network to true/);
    expect(() =>
      normalizePluginHttpRouteOptions("justflows.review", {
        network: true,
        mcp: { name: "review_form", description: "x", capability: "site:admin" },
      }),
    ).toThrow(/agents/);
  });

  it("needs platform:network to register", async () => {
    const without = await contextFor([], (ctx) => ctx.http.get("form", async () => ({}), { network: true }));
    expect(String(without.failure)).toMatch(/platform:network/);
    const withIt = await contextFor(["platform:network"], (ctx) => ctx.http.get("form", async () => ({}), { network: true }));
    expect(withIt.failure).toBeUndefined();
    expect(withIt.loader.httpRouter.match("GET", "/ext/justflows.review/form")?.route.network).toBe(true);
  });
});

describe("ctx.holds and ctx.audit", () => {
  it("gives holds only to a plugin with platform:tenancy", async () => {
    expect((await contextFor([])).ctx.holds).toBeUndefined();
    expect((await contextFor(["platform:tenancy"])).ctx.holds).toBe(HOLDS);
  });

  it("gives every plugin the audit log", async () => {
    expect(typeof (await contextFor([])).ctx.audit?.log).toBe("function");
  });
});
