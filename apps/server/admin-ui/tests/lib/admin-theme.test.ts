// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_THEME_COOKIE,
  applyAdminTheme,
  currentAdminTheme,
  followSystemTheme,
  onAdminThemeChange,
  parseAdminTheme,
  readAdminTheme,
} from "../../src/lib/admin-theme";

afterEach(() => {
  applyAdminTheme("system");
});

describe("admin theme", () => {
  it("accepts only light and dark, anything else follows the system", () => {
    expect(parseAdminTheme("light")).toBe("light");
    expect(parseAdminTheme("dark")).toBe("dark");
    expect(parseAdminTheme("blue")).toBe("system");
    expect(parseAdminTheme(undefined)).toBe("system");
  });

  it("applies the choice to <html> and remembers it in the cookie", () => {
    applyAdminTheme("dark");
    expect(document.documentElement.dataset.jfTheme).toBe("dark");
    expect(document.cookie).toContain(`${ADMIN_THEME_COOKIE}=dark`);
    expect(readAdminTheme()).toBe("dark");
    expect(currentAdminTheme()).toBe("dark");

    applyAdminTheme("system");
    expect(document.documentElement.dataset.jfTheme).toBe("light");
    expect(readAdminTheme()).toBe("system");
  });

  /**
   * "System" tells plugin frames the scheme the OS resolves to, never `""`:
   * a frame left to follow the system stayed light and got a white canvas.
   */
  it("tells plugin frames the scheme System resolves to", () => {
    const matchMedia = vi.fn((query: string) => ({ matches: query === "(prefers-color-scheme: dark)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.stubGlobal("matchMedia", matchMedia);
    try {
      applyAdminTheme("system");
      expect(currentAdminTheme()).toBe("dark");
      applyAdminTheme("light");
      expect(currentAdminTheme()).toBe("light");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  /**
   * Plugin frames built with an older admin bridge copy `data-jf-theme` from
   * the admin, so with "System" it must hold the resolved scheme and follow
   * the OS, and tell open frames when it changes.
   */
  it("keeps data-jf-theme at the OS scheme while following the system", () => {
    let onChange: (() => void) | undefined;
    const media = {
      matches: true,
      addEventListener: vi.fn((_type: string, fn: () => void) => { onChange = fn; }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal("matchMedia", vi.fn(() => media));
    try {
      applyAdminTheme("system");
      const stop = followSystemTheme();
      expect(document.documentElement.dataset.jfTheme).toBe("dark");
      const listener = vi.fn();
      const unlisten = onAdminThemeChange(listener);
      media.matches = false;
      onChange?.();
      expect(document.documentElement.dataset.jfTheme).toBe("light");
      expect(listener).toHaveBeenCalledTimes(1);

      /** An explicit choice is left alone when the OS switches. */
      applyAdminTheme("dark");
      listener.mockClear();
      media.matches = false;
      onChange?.();
      expect(document.documentElement.dataset.jfTheme).toBe("dark");
      expect(listener).not.toHaveBeenCalled();
      unlisten();
      stop();
      expect(media.removeEventListener).toHaveBeenCalledWith("change", onChange);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("notifies listeners so plugin frames can follow the switch", () => {
    const listener = vi.fn();
    const stop = onAdminThemeChange(listener);
    applyAdminTheme("light");
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    applyAdminTheme("dark");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
