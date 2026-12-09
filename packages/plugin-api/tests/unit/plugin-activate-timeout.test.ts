import { describe, it, expect } from "vitest";
import { App, type AppConfig } from "@justflows/core";
import type { PluginModule, PluginContext } from "@justflows/sdk";
import { PluginLoader, PluginActivateTimeoutError, DEFAULT_ACTIVATE_TIMEOUT_MS } from "../../src/loader.js";

const CONFIG = {
  env: "test",
  url: "http://localhost:3000",
  logLevel: "error",
} as unknown as AppConfig;

function makePlugin(id: string, activate: (ctx: PluginContext) => void | Promise<void>): PluginModule {
  return {
    manifest: {
      id,
      name: "Acme Test",
      version: "1.0.0",
      license: "GPL-2.0-or-later",
      permissions: [],
      main: "index.js",
    } as PluginModule["manifest"],
    activate,
    deleteData: async () => undefined,
  };
}

describe("plugin activate time limit", () => {
  it("defaults to 30 seconds", () => {
    expect(DEFAULT_ACTIVATE_TIMEOUT_MS).toBe(30_000);
  });

  it("skips a plugin whose activate never finishes and lets the next one start", async () => {
    const app = new App(CONFIG);
    const loader = new PluginLoader(app, { activateTimeoutMs: 20 });
    loader.register(makePlugin("justflows.hangs", () => new Promise<void>(() => undefined)));
    loader.register(makePlugin("justflows.quick", () => undefined));

    await expect(loader.activate("justflows.hangs", "site-1")).rejects.toBeInstanceOf(PluginActivateTimeoutError);
    await expect(loader.activate("justflows.hangs", "site-1")).rejects.toThrow(/did not finish activate within/);
    expect(loader.getPlugin("justflows.hangs")?.state).toBe("error");

    await loader.activate("justflows.quick", "site-1");
    expect(loader.getPlugin("justflows.quick")?.state).toBe("active");
  });

  it("removes what a timed-out activate registers after the deadline", async () => {
    const app = new App(CONFIG);
    const loader = new PluginLoader(app, { activateTimeoutMs: 20 });
    let finish: () => void = () => undefined;
    let ctxSeen: PluginContext | undefined;
    loader.register(
      makePlugin("justflows.late", async (ctx) => {
        ctxSeen = ctx;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        ctx.hooks.filter("test.late", (value: unknown) => `${String(value)}-late`);
      }),
    );

    await expect(loader.activate("justflows.late", "site-1")).rejects.toBeInstanceOf(PluginActivateTimeoutError);
    expect(ctxSeen).toBeDefined();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await app.hooks.applyFilter("test.late", "value", {})).toBe("value");
    expect(loader.getPlugin("justflows.late")?.state).toBe("error");
  });

  it("keeps a plugin that finishes in time", async () => {
    const app = new App(CONFIG);
    const loader = new PluginLoader(app, { activateTimeoutMs: 200 });
    loader.register(
      makePlugin("justflows.slowish", async (ctx) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        ctx.hooks.filter("test.slowish", (value: unknown) => `${String(value)}-ok`);
      }),
    );
    await loader.activate("justflows.slowish", "site-1");
    expect(loader.getPlugin("justflows.slowish")?.state).toBe("active");
    expect(await app.hooks.applyFilter("test.slowish", "value", {})).toBe("value-ok");
  });
});
