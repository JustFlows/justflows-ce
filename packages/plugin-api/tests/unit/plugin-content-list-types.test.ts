import { describe, it, expect } from "vitest";
import { App, type AppConfig } from "@justflows/core";
import type { PluginModule, PluginContext, PluginContentApi } from "@justflows/sdk";
import { PluginLoader } from "../../src/loader.js";

const CONFIG = { env: "test", url: "http://localhost:3000", logLevel: "error" } as unknown as AppConfig;

const types = [{ slug: "artikel", label: "Artikel", pluralLabel: "Artikelen" }];

async function contextWith(permissions: string[], withListTypes = true): Promise<PluginContext> {
  const inner = { listPublished: async () => [], ...(withListTypes ? { listTypes: async () => types } : {}) } as unknown as PluginContentApi;
  const loader = new PluginLoader(new App(CONFIG), { contentFactory: () => inner });
  let seen: PluginContext | undefined;
  const plugin: PluginModule = {
    manifest: { id: "acme.reader", name: "Reader", version: "1.0.0", license: "MIT", permissions, main: "index.js" } as PluginModule["manifest"],
    activate: (ctx) => {
      seen = ctx;
    },
    deleteData: async () => undefined,
  };
  loader.register(plugin);
  await loader.activate("acme.reader", "site-1");
  return seen!;
}

describe("ctx.content.listTypes", () => {
  it("returns the host's content types with content:read", async () => {
    const ctx = await contextWith(["content:read"]);
    expect(await ctx.content.listTypes?.()).toEqual(types);
  });

  it("refuses without content:read", async () => {
    const ctx = await contextWith([]);
    expect(() => ctx.content.listTypes?.()).toThrow(/content:read/);
  });

  it("is absent when the host has none", async () => {
    const ctx = await contextWith(["content:read"], false);
    expect(ctx.content.listTypes).toBeUndefined();
  });
});
