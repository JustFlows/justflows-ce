// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { PREVIEW_VALUE_MAX, previewValuesSchema } from "../../../src/lib/email/preview-values.js";

describe("email preview values", () => {
  it("takes a newsletter's whole text, longer than the old 4,000-character limit", () => {
    const body = "word ".repeat(2_000);
    expect(body.length).toBe(10_000);
    expect(previewValuesSchema.safeParse({ message_body: body }).success).toBe(true);
    expect(previewValuesSchema.safeParse({ message_body: "x".repeat(PREVIEW_VALUE_MAX) }).success).toBe(true);
  });

  it("refuses a value over the limit, and anything that is not text", () => {
    expect(previewValuesSchema.safeParse({ message_body: "x".repeat(PREVIEW_VALUE_MAX + 1) }).success).toBe(false);
    expect(previewValuesSchema.safeParse({ message_body: 5 }).success).toBe(false);
  });
});
