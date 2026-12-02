// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (siteId: string, key: string) => store.get(`${siteId}|${key}`) ?? null,
  setSiteSetting: async (siteId: string, key: string, value: unknown) => void store.set(`${siteId}|${key}`, value),
}));

const { loadThemeSetupSteps, setThemeStepDone, themeSetupStepsFromManifest, THEME_STEPS_DONE_KEY } = await import(
  "../../../src/lib/admin/theme-setup-steps.js"
);

const theme = {
  theme_id: "acme.zine",
  manifest: {
    setupSteps: [
      { id: "menu", label: { en: "Set up your main menu", nl: "Stel je hoofdmenu in" }, path: "menus" },
      { id: "colours", label: "Pick your colours", path: "/themes/customize" },
    ],
  },
};

beforeEach(() => store.clear());

describe("theme setup steps", () => {
  it("keeps well-formed steps and resolves their admin page", () => {
    expect(themeSetupStepsFromManifest(theme.manifest)).toEqual([
      { id: "menu", label: { en: "Set up your main menu", nl: "Stel je hoofdmenu in" }, href: "/admin/menus" },
      { id: "colours", label: "Pick your colours", href: "/admin/themes/customize" },
    ]);
  });

  it("drops steps that leave the admin, repeat an id, lack a label, or exceed three", () => {
    const steps = themeSetupStepsFromManifest({
      setupSteps: [
        { id: "a", label: "A", path: "https://evil.example" },
        { id: "b", label: "B", path: "../outside" },
        { id: "c", label: "C", path: "javascript:alert(1)" },
        { id: "d", path: "menus" },
        { id: "ok", label: "OK", path: "content/new?type=page" },
        { id: "ok", label: "Again", path: "menus" },
      ],
    });
    /** Only the first well-formed "ok" survives, so bad entries never hide good ones. */
    expect(steps).toEqual([{ id: "ok", label: "OK", href: "/admin/content/new?type=page" }]);
    const four = themeSetupStepsFromManifest({ setupSteps: ["w", "x", "y", "z"].map((id) => ({ id, label: id, path: "menus" })) });
    expect(four.map((step) => step.id)).toEqual(["w", "x", "y"]);
  });

  it("is open until an administrator marks it done, per site and theme", async () => {
    expect((await loadThemeSetupSteps("s1", theme)).map((step) => step.done)).toEqual([false, false]);
    expect(await setThemeStepDone("s1", theme, "menu", true)).toBe(true);
    expect((await loadThemeSetupSteps("s1", theme)).map((step) => step.done)).toEqual([true, false]);
    expect((await loadThemeSetupSteps("s2", theme)).map((step) => step.done)).toEqual([false, false]);
    expect(store.get(`s1|${THEME_STEPS_DONE_KEY}`)).toEqual(["acme.zine:menu"]);
    await setThemeStepDone("s1", theme, "menu", false);
    expect((await loadThemeSetupSteps("s1", theme))[0]!.done).toBe(false);
  });

  it("refuses to mark a step the active theme does not declare", async () => {
    expect(await setThemeStepDone("s1", theme, "invented", true)).toBe(false);
    expect(await setThemeStepDone("s1", null, "menu", true)).toBe(false);
    expect(store.size).toBe(0);
  });
});
