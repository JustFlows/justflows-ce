// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";
import { App, type AppConfig } from "@justflows/core";
import type { PluginContext, PluginModule } from "@justflows/sdk";
import { PluginLoader } from "../../src/loader.js";

const CONFIG = { env: "test", url: "http://localhost:3000", logLevel: "error" } as unknown as AppConfig;

function plugin(id: string, permissions: string[], activate: (ctx: PluginContext) => void): PluginModule {
  return {
    manifest: { id, name: id, version: "1.0.0", license: "GPL-2.0-or-later", permissions, main: "index.js" } as PluginModule["manifest"],
    activate,
    deleteData: async () => undefined,
  };
}

async function jobsFor(enqueue: () => Promise<void>, permissions = ["jobs:register"]): Promise<PluginContext["jobs"]> {
  const loader = new PluginLoader(new App(CONFIG), { jobsFactory: () => ({ register: vi.fn(), enqueue }) });
  let ctx: PluginContext | undefined;
  loader.register(plugin("acme.mailer", permissions, (context) => (ctx = context)));
  await loader.activate("acme.mailer", "site-1");
  return ctx!.jobs;
}

describe("plugin jobs", () => {
  it("hands back the queue's promise, so awaiting enqueue waits and sees a failure", async () => {
    let finish: () => void = () => {};
    const jobs = await jobsFor(() => new Promise<void>((resolve) => (finish = resolve)));
    let done = false;
    const pending = Promise.resolve(jobs.enqueue("send")).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    finish();
    await pending;
    expect(done).toBe(true);

    const failing = await jobsFor(() => Promise.reject(new Error("queue down")));
    await expect(failing.enqueue("send")).rejects.toThrow("queue down");
  });

  it("refuses jobs without the jobs:register permission", async () => {
    const jobs = await jobsFor(async () => undefined, []);
    expect(() => jobs.enqueue("send")).toThrow(/jobs:register/);
  });
});
