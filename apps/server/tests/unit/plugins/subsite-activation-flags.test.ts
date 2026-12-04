// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { flagMustStayOn, limitsKeepingSubsiteFlags } from "../../../src/lib/plugins/subsite-activation-flags.js";

describe("subsite plugin flags during an update", () => {
  it("treats a missing flag as on and refuses to store 0", () => {
    expect(flagMustStayOn(null, 0)).toBe(true);
    expect(flagMustStayOn(null, null)).toBe(false);
    expect(flagMustStayOn(null, 1)).toBe(false);
  });

  it("keeps a stored on value from being cleared or set to 0", () => {
    expect(flagMustStayOn(1, 0)).toBe(true);
    expect(flagMustStayOn(1, null)).toBe(true);
    expect(flagMustStayOn(1, 1)).toBe(false);
  });

  it("leaves a flag that was already off", () => {
    expect(flagMustStayOn(0, 0)).toBe(false);
    expect(flagMustStayOn(0, null)).toBe(false);
    expect(flagMustStayOn(0, 1)).toBe(false);
  });

  it("drops a new 0 and puts a cleared on flag back when merging", () => {
    const stored = new Map<string, number>([["justflows.partners.enabled", 1], ["justflows.shop.enabled", 0]]);
    const incoming = {
      "justflows.partners.enabled": 0,
      "justflows.shop.enabled": 0,
      "justflows.bookings.enabled": 0,
      "users": 4,
    };
    expect(limitsKeepingSubsiteFlags(stored, incoming, "merge")).toEqual({
      "justflows.partners.enabled": 1,
      "justflows.shop.enabled": 0,
      users: 4,
    });
  });

  it("keeps an omitted on flag when the whole site limit set is replaced", () => {
    const stored = new Map<string, number>([["justflows.partners.enabled", 1]]);
    expect(limitsKeepingSubsiteFlags(stored, { users: 3 }, "replace")).toEqual({
      users: 3,
      "justflows.partners.enabled": 1,
    });
  });
});
