// SPDX-License-Identifier: MIT

import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runningSandboxCount, SandboxProcess, sandboxProcessCap, sandboxSupported } from "../../../src/lib/plugins/sandbox/sandbox-host.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = path.resolve(here, "../../fixtures/sandbox/neighbour");

function sandbox(siteId: string): SandboxProcess {
  return new SandboxProcess(
    {
      pluginId: "test.neighbour",
      version: "1.0.0",
      siteId,
      pluginDir,
      entry: path.join(pluginDir, "index.js"),
      permissions: [],
      runtime: { justflows: "test" },
      cacheEnabled: false,
      httpBase: "/api/plugins/test.neighbour",
    },
    async () => null,
  );
}

const boxes: SandboxProcess[] = [];
const original = process.env.JF_SANDBOX_MAX_PROCESSES;

afterEach(() => {
  for (const box of boxes.splice(0)) box.stop();
  if (original === undefined) delete process.env.JF_SANDBOX_MAX_PROCESSES;
  else process.env.JF_SANDBOX_MAX_PROCESSES = original;
});

describe("sandbox process cap setting", () => {
  it("reads JF_SANDBOX_MAX_PROCESSES within 1–1000 and defaults to 20", () => {
    expect(sandboxProcessCap({})).toBe(20);
    expect(sandboxProcessCap({ JF_SANDBOX_MAX_PROCESSES: "4" })).toBe(4);
    expect(sandboxProcessCap({ JF_SANDBOX_MAX_PROCESSES: "0" })).toBe(20);
    expect(sandboxProcessCap({ JF_SANDBOX_MAX_PROCESSES: "5000" })).toBe(1000);
  });
});

describe.skipIf(!sandboxSupported())("sandbox process cap", () => {
  it("stops the least recently used idle process to make room, and it starts again when called", async () => {
    process.env.JF_SANDBOX_MAX_PROCESSES = "2";
    const [a, b, c] = [sandbox("site-a"), sandbox("site-b"), sandbox("site-c")];
    boxes.push(a, b, c);
    await a.start();
    await b.start();
    const before = runningSandboxCount();
    a.lastActive = Date.now() - 60_000;
    b.lastActive = Date.now() - 30_000;

    await c.start();

    expect(a.pid).toBeNull();
    expect(b.pid).not.toBeNull();
    expect(runningSandboxCount()).toBe(before);

    await a.start();
    expect(a.pid).not.toBeNull();
    expect(a.isStopped).toBe(false);
  }, 30_000);

  it("never stops a process that was used a moment ago", async () => {
    process.env.JF_SANDBOX_MAX_PROCESSES = "1";
    const [a, b] = [sandbox("site-a"), sandbox("site-b")];
    boxes.push(a, b);
    await a.start();
    await b.start();
    expect(a.pid).not.toBeNull();
    expect(b.pid).not.toBeNull();
  }, 30_000);
});
