// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_THEME_COOKIE,
  applyAdminTheme,
  currentAdminTheme,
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
    expect(document.documentElement.dataset.jfTheme).toBeUndefined();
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

  it("notifies listeners when the OS switches between light and dark", () => {
    let onChange: (() => void) | undefined;
    const media = {
      matches: false,
      addEventListener: vi.fn((_type: string, fn: () => void) => { onChange = fn; }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal("matchMedia", vi.fn(() => media));
    try {
      const listener = vi.fn();
      const stop = onAdminThemeChange(listener);
      onChange?.();
      expect(listener).toHaveBeenCalledTimes(1);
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
