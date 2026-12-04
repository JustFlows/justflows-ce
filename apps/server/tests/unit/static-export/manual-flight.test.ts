// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/lib/static-export/action-cooldown.js", () => ({
  reserveStaticExportAction: vi.fn(async () => ({ ok: true })),
  staticExportCooldownMessage: (seconds: number) => `wait ${seconds}`,
}));

const cooldown = await import("../../../src/lib/static-export/action-cooldown.js");
const flight = await import("../../../src/lib/static-export/manual-flight.js");
const { readSiteStaticExport } = await import("../../../src/lib/static-export/site-actions.js");

describe("manual export slot", () => {
  it("does not look up a website when the id is not a uuid", async () => {
    await expect(readSiteStaticExport("../etc")).resolves.toMatchObject({
      status: 404,
      body: { error: "That website was not found." },
    });
  });

  beforeEach(() => {
    flight.resetManualExportState();
    vi.mocked(cooldown.reserveStaticExportAction).mockReset();
    vi.mocked(cooldown.reserveStaticExportAction).mockResolvedValue({ ok: true });
  });

  it("runs one export at a time and frees the slot when it finishes", async () => {
    const first = flight.beginManualExport("site-a");
    expect(first).not.toBeNull();
    expect(flight.beginManualExport("site-b")).toBeNull();
    let release: () => void = () => {};
    const run = new Promise<void>((resolve) => {
      release = resolve;
    });
    flight.watchManualExport(first!, run);
    expect(flight.manualExportBusy()).toBe(true);
    release();
    await run;
    await Promise.resolve();
    expect(flight.manualExportBusy()).toBe(false);
    expect(flight.manualExportJob("site-a")?.id).toBe(first!.id);
  });

  it("releases the slot when the website is still inside its window", async () => {
    vi.mocked(cooldown.reserveStaticExportAction).mockResolvedValueOnce({ ok: false, retryAfterSeconds: 30 });
    const claimed = await flight.claimManualExport("site-a");
    expect(claimed).toMatchObject({ ok: false, status: 429, retryAfterSeconds: 30 });
    expect(flight.manualExportBusy()).toBe(false);
    expect(flight.manualExportJob("site-a")).toBeNull();
  });

  it("forgets the oldest finished job once one hundred websites have a record", async () => {
    for (let index = 0; index < 100; index += 1) {
      const job = flight.beginManualExport(`site-${index}`);
      expect(job).not.toBeNull();
      const done = Promise.resolve();
      flight.watchManualExport(job!, done);
      await done;
      await Promise.resolve();
    }
    expect(flight.manualExportBusy()).toBe(false);
    const extra = flight.beginManualExport("site-extra");
    expect(extra).not.toBeNull();
    expect(flight.manualExportJob("site-0")).toBeNull();
    expect(flight.manualExportJob("site-99")).not.toBeNull();
    expect(flight.manualExportJob("site-extra")?.id).toBe(extra!.id);
    flight.abortManualExport(extra!);
  });
});
