// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { relativeTime } from "../../src/lib/relative-time";
import { greetingKey } from "../../src/pages/admin/dashboard/DashboardPage";

describe("relativeTime", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  it("reads past and future times in the admin language", () => {
    expect(relativeTime("2026-12-01T11:48:00Z", "en", now)).toBe("12 minutes ago");
    expect(relativeTime("2026-12-04T12:00:00Z", "en", now)).toBe("in 3 days");
    expect(relativeTime("2026-12-01T11:59:40Z", "en", now)).toBe("now");
    expect(relativeTime("2026-11-30T12:00:00Z", "nl", now)).toBe("gisteren");
  });
  it("returns an unreadable date unchanged", () => {
    expect(relativeTime("not a date", "en", now)).toBe("not a date");
  });
});

describe("greetingKey", () => {
  it("follows the viewer's clock", () => {
    expect(greetingKey(8)).toBe("home.greeting.morning");
    expect(greetingKey(13)).toBe("home.greeting.afternoon");
    expect(greetingKey(21)).toBe("home.greeting.evening");
  });
});
