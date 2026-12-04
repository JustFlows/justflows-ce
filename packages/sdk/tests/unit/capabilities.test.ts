import { describe, expect, it } from "vitest";
import { effectiveCapabilities, ROLE_CAPABILITIES, scopeAllows, USER_CAPABILITIES } from "../../src/capabilities.js";

describe("access policies", () => {
  it("exposes mail operations as role-assignable capabilities", () => {
    expect(USER_CAPABILITIES).toContain("mail:read");
    expect(USER_CAPABILITIES).toContain("mail:manage");
  });

  it("keeps comment spam policy on its own capability", () => {
    expect(USER_CAPABILITIES).toContain("comments:rules:manage");
    expect(ROLE_CAPABILITIES["administrator"]).toContain("comments:rules:manage");
    expect(ROLE_CAPABILITIES["editor"]).not.toContain("comments:rules:manage");
  });

  it("exposes system email template editing as its own capability pair", () => {
    expect(USER_CAPABILITIES).toContain("email-templates:read");
    expect(USER_CAPABILITIES).toContain("email-templates:manage");
  });

  it("layers grants and lets explicit denies win", () => {
    expect(effectiveCapabilities(["content:read", "content:update"], {
      grants: ["content:publish"],
      denies: ["content:update", "content:publish"],
    })).toEqual(["content:read"]);
  });

  it("requires every populated resource scope to match", () => {
    const scope = { contentTypes: ["post"], locales: ["nl-NL"], ownership: "self" as const };
    expect(scopeAllows(scope, { contentType: "post", locale: "nl-NL", ownerId: "user-1" }, "user-1")).toBe(true);
    expect(scopeAllows(scope, { contentType: "page", locale: "nl-NL", ownerId: "user-1" }, "user-1")).toBe(false);
    expect(scopeAllows(scope, { contentType: "post", locale: "en", ownerId: "user-1" }, "user-1")).toBe(false);
    expect(scopeAllows(scope, { contentType: "post", locale: "nl-NL", ownerId: "user-2" }, "user-1")).toBe(false);
  });
});
