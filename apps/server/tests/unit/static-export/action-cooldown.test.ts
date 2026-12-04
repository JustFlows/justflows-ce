// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const stored = vi.hoisted(() => ({ value: null as number | null, fail: false }));

vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  SiteSettingContentionError: class SiteSettingContentionError extends Error {
    constructor(key: string) {
      super(key);
      this.name = "SiteSettingContentionError";
    }
  },
  updateSiteSettingAtomically: async (
    _siteId: string,
    _key: string,
    mutate: (current: number | null) => number | null,
  ) => {
    if (stored.fail) {
      const { SiteSettingContentionError } = await import("../../../src/lib/settings/site-settings.js");
      throw new SiteSettingContentionError("static_export_action_at");
    }
    const next = mutate(stored.value);
    stored.value = next;
    return next;
  },
}));

const { reserveStaticExportAction, STATIC_EXPORT_ACTION_COOLDOWN_MS } = await import(
  "../../../src/lib/static-export/action-cooldown.js"
);

describe("static export action cooldown", () => {
  beforeEach(() => {
    stored.value = null;
    stored.fail = false;
  });

  it("allows one action and refuses the next until the window passes", async () => {
    const start = 1_700_000_000_000;
    await expect(reserveStaticExportAction("site-a", start)).resolves.toEqual({ ok: true });
    const blocked = await reserveStaticExportAction("site-a", start + 1_000);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.retryAfterSeconds).toBe(Math.ceil((STATIC_EXPORT_ACTION_COOLDOWN_MS - 1_000) / 1000));
    await expect(reserveStaticExportAction("site-a", start + STATIC_EXPORT_ACTION_COOLDOWN_MS)).resolves.toEqual({ ok: true });
  });

  it("asks the caller to retry when two saves collide", async () => {
    stored.fail = true;
    await expect(reserveStaticExportAction("site-a", 10)).resolves.toEqual({ ok: false, retryAfterSeconds: 1 });
  });
});
