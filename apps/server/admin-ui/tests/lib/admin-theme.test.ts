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
    expect(currentAdminTheme()).toBe("");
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
