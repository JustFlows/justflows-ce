// SPDX-License-Identifier: MIT
// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The admin's colours meet WCAG 2.2 AA in every scheme block of admin.css
 * (light, dark by preference, dark by choice, and the builder's local
 * light/dark scopes): text 4.5:1 on every surface it sits on (1.4.3), and the
 * edges of fields and switches 3:1 (1.4.11).
 */

const file = ["admin-ui/src/styles/admin.css", "src/styles/admin.css"].map((rel) => path.resolve(process.cwd(), rel)).find((candidate) => fs.existsSync(candidate))!;
const css = fs.readFileSync(file, "utf8");

/** Every block that sets the palette, as token → hex. */
function schemeBlocks(): Array<{ selector: string; tokens: Record<string, string> }> {
  const blocks: Array<{ selector: string; tokens: Record<string, string> }> = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*--jf-bg:\s*#[0-9a-f]{6}[^{}]*)\}/gi)) {
    const tokens: Record<string, string> = {};
    for (const [, name, hex] of match[2]!.matchAll(/--jf-([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)) tokens[name!] = hex!.toLowerCase();
    blocks.push({ selector: match[1]!.trim().split("\n").pop()!.trim(), tokens });
  }
  return blocks;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const SURFACES = ["bg", "surface", "surface-2", "surface-3"];
const TEXT = ["text", "text-2", "text-3", "accent", "success", "warning", "danger"];
/** Coloured text on its own tinted background (badges, alerts, the active menu row). */
const ON_SOFT: Array<[string, string]> = [
  ["accent", "accent-soft"],
  ["text", "accent-soft"],
  ["text-2", "accent-soft"],
  ["success", "success-soft"],
  ["warning", "warning-soft"],
  ["danger", "danger-soft"],
  ["accent-contrast", "accent"],
  ["accent-contrast", "accent-hover"],
];

describe("admin colour contrast", () => {
  const blocks = schemeBlocks();

  it("finds the light and dark palettes", () => {
    expect(blocks.length).toBeGreaterThanOrEqual(4);
  });

  for (const { selector, tokens } of blocks) {
    it(`meets AA for text in ${selector}`, () => {
      const failures: string[] = [];
      for (const fg of TEXT) for (const bg of SURFACES) if (contrast(tokens[fg]!, tokens[bg]!) < 4.5) failures.push(`${fg} on ${bg}: ${contrast(tokens[fg]!, tokens[bg]!).toFixed(2)}`);
      for (const [fg, bg] of ON_SOFT) if (contrast(tokens[fg]!, tokens[bg]!) < 4.5) failures.push(`${fg} on ${bg}: ${contrast(tokens[fg]!, tokens[bg]!).toFixed(2)}`);
      expect(failures).toEqual([]);
    });

    it(`gives fields and switches a 3:1 edge in ${selector}`, () => {
      const failures = SURFACES.filter((bg) => contrast(tokens["control-border"]!, tokens[bg]!) < 3).map(
        (bg) => `control-border on ${bg}: ${contrast(tokens["control-border"]!, tokens[bg]!).toFixed(2)}`,
      );
      expect(failures).toEqual([]);
    });
  }

  it("draws a solid accent ring, not the pale halo, on keyboard focus", () => {
    const pale: string[] = [];
    for (const match of css.matchAll(/([^{}]*:focus-visible[^{}]*)\{([^{}]*)\}/g)) {
      if (/var\(--jf-ring\)/.test(match[2]!)) pale.push(match[1]!.trim());
      if (/outline:\s*none/.test(match[2]!) && !/box-shadow|outline:\s*\d/.test(match[2]!) && !/data-notice-focused/.test(match[1]!)) pale.push(`${match[1]!.trim()} (no ring)`);
    }
    expect(pale).toEqual([]);
  });
});
