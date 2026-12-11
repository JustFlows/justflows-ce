// SPDX-License-Identifier: MIT
import { sanitizeBlockStyleProp } from "@justflows/blocks";

/**
 * Carries a block-editor block's own styling over to a Justflows block style
 * (`props.style`, see `@justflows/blocks` `block-style.ts`).
 *
 * WordPress stores what an editor set on a block in its attributes: spacing
 * (`style.spacing`), colours (`backgroundColor`, `textColor`, `style.color`),
 * font size (`fontSize`, `style.typography.fontSize`), text alignment,
 * wide/full alignment, corner rounding and a minimum height. Justflows
 * expresses the same things as steps on the theme's scales, so lengths are
 * rounded to the nearest step and the theme keeps control of the exact sizes.
 *
 * Theme colours are stored by name (`accent-2`) and their values live in the
 * theme, not in the export. They are resolved through `presetColor` when the
 * caller has a palette, and otherwise left to the Justflows theme and counted.
 */

/** Pixel size of each space step with the default 8px unit (`--space-1` … `--space-8`). */
const SPACE_STEP_PX: [string, number][] = [
  ["1", 4], ["2", 8], ["3", 12], ["4", 20], ["5", 32], ["6", 48], ["7", 72], ["8", 104],
];

/**
 * WordPress spacing presets (`var:preset|spacing|50`) to space steps. The
 * numbers are the same across core and most block themes; the sizes behind
 * them differ, so this keeps their order rather than exact values.
 */
const SPACING_PRESET_STEP: Record<string, string> = {
  "10": "2", "20": "3", "30": "4", "40": "5", "50": "6", "60": "7", "70": "7", "80": "8",
};

/** WordPress font size presets to text size steps. */
const FONT_PRESET_STEP: Record<string, string> = {
  "x-small": "xs",
  small: "sm",
  normal: "base",
  medium: "lg",
  large: "xl",
  "x-large": "3xl",
  "xx-large": "4xl",
  huge: "4xl",
};

/** Pixel size of each text size step (`FONT_SIZE_FALLBACK` in `block-style.ts`). */
const FONT_STEP_PX: [string, number][] = [
  ["xs", 12], ["sm", 14], ["base", 16], ["lg", 18], ["xl", 20], ["2xl", 24], ["3xl", 30], ["4xl", 36],
];

/** Blocks whose styling is carried over; third-party blocks are kept as HTML or unwrapped, so their styles are not. */
export const STYLED_BLOCKS = new Set([
  "core/paragraph",
  "core/heading",
  "core/list",
  "core/quote",
  "core/pullquote",
  "core/verse",
  "core/preformatted",
  "core/code",
  "core/table",
  "core/image",
  "core/group",
  "core/row",
  "core/stack",
  "core/columns",
  "core/column",
  "core/cover",
  "core/media-text",
  "core/buttons",
  "core/button",
  "core/details",
  "core/separator",
]);

/** Blocks where `align: left|center|right` means text alignment rather than block placement. */
const TEXT_BLOCKS = new Set(["core/paragraph", "core/heading", "core/list", "core/quote", "core/pullquote", "core/verse"]);

/** Blocks where `align: wide|full` sets how wide the block runs. */
const WIDE_BLOCKS = new Set(["core/group", "core/row", "core/stack", "core/columns", "core/cover", "core/media-text", "core/image", "core/table"]);

/** Looks up a theme colour by its WordPress slug. */
export type PresetColor = (slug: string) => string | undefined;

export interface WpBlockStyle {
  /** The Justflows style, compacted; undefined when nothing carried over. */
  style?: Record<string, unknown>;
  /** Theme colours the block uses that could not be resolved. */
  unresolvedColors: number;
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

/** A plain CSS length in px (`20px`, `1.5rem`, `0`), or null for anything else such as `clamp()`. */
function lengthPx(value: string): number | null {
  const match = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(value);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  if (!match[2]) return n === 0 ? 0 : null;
  return match[2] === "px" ? n : n * 16;
}

function nearest(px: number, steps: [string, number][]): string {
  let best = steps[0]!;
  for (const step of steps) if (Math.abs(step[1] - px) < Math.abs(best[1] - px)) best = step;
  return best[0];
}

/** The preset slug in `var:preset|<kind>|slug` or `var(--wp--preset--<kind>--slug)`. */
function presetSlug(value: string, kind: string): string | null {
  const short = new RegExp(`^var:preset\\|${kind}\\|([a-z0-9-]+)$`, "i").exec(value);
  if (short) return short[1]!.toLowerCase();
  const long = new RegExp(`^var\\(--wp--preset--${kind}--([a-z0-9-]+)\\)$`, "i").exec(value);
  return long ? long[1]!.toLowerCase() : null;
}

/** A spacing value to a space step, or "" when it has no counterpart. */
export function spaceStep(raw: unknown): string {
  const value = str(raw);
  if (!value) return "";
  const preset = presetSlug(value, "spacing");
  if (preset) return SPACING_PRESET_STEP[preset] ?? "";
  const px = lengthPx(value);
  if (px === null || px < 0) return "";
  return px === 0 ? "0" : nearest(px, SPACE_STEP_PX);
}

/** A font size (preset slug, `var:preset|font-size|…` or a length) to a text size step. */
export function fontStep(raw: unknown): string {
  const value = str(raw);
  if (!value) return "";
  const slug = presetSlug(value, "font-size") ?? (/^[a-z][a-z0-9-]*$/.test(value) ? value : null);
  if (slug) return FONT_PRESET_STEP[slug] ?? "";
  const px = lengthPx(value);
  return px && px > 0 ? nearest(px, FONT_STEP_PX) : "";
}

function radiusPreset(raw: unknown): string {
  const corners = obj(raw);
  const value = str(raw) || str(corners["topLeft"]) || str(corners["topRight"]);
  if (!value) return "";
  if (value === "50%" || value === "100%") return "pill";
  const px = lengthPx(value);
  if (px === null || px < 0) return "";
  if (px === 0) return "none";
  if (px <= 8) return "sm";
  if (px <= 13) return "md";
  if (px <= 40) return "lg";
  return "pill";
}

/** Read one colour: a theme colour by slug or preset reference, or a literal CSS colour. */
function colour(slug: unknown, raw: unknown, presetColor: PresetColor | undefined, missing: { count: number }): string {
  const name = str(slug) || presetSlug(str(raw), "color");
  if (name) {
    const value = presetColor?.(name);
    if (value) return value;
    missing.count++;
    return "";
  }
  return str(raw);
}

/** The Justflows style for one WordPress block's attributes. */
export function wpBlockStyle(name: string, attrs: Record<string, unknown>, presetColor?: PresetColor): WpBlockStyle {
  const style = obj(attrs["style"]);
  const spacing = obj(style["spacing"]);
  const padding = obj(spacing["padding"]);
  const margin = obj(spacing["margin"]);
  const color = obj(style["color"]);
  const typography = obj(style["typography"]);
  const dimensions = obj(style["dimensions"]);
  const missing = { count: 0 };

  const align = str(attrs["align"]);
  const textAlign =
    str(attrs["textAlign"]) ||
    str(typography["textAlign"]) ||
    (TEXT_BLOCKS.has(name) && ["left", "center", "right"].includes(align) ? align : "");
  const width = WIDE_BLOCKS.has(name) && (align === "wide" || align === "full") ? align : "";
  /** Groups keep `style.dimensions.minHeight: "80vh"`; covers keep `minHeight: 80` with `minHeightUnit: "vh"`. */
  const minHeight =
    /^(\d+(?:\.\d+)?)vh$/.exec(str(dimensions["minHeight"])) ??
    (attrs["minHeightUnit"] === "vh" && typeof attrs["minHeight"] === "number" ? [ "", String(attrs["minHeight"]) ] : null);

  const raw: Record<string, unknown> = {
    padTop: spaceStep(padding["top"]),
    padBottom: spaceStep(padding["bottom"]),
    padX: spaceStep(padding["left"]) || spaceStep(padding["right"]),
    marginTop: spaceStep(margin["top"]),
    marginBottom: spaceStep(margin["bottom"]),
    width,
    minHeight: minHeight ? Math.round(Number(minHeight[1])) : 0,
    textAlign,
    fontSize: fontStep(attrs["fontSize"]) || fontStep(typography["fontSize"]),
    radius: radiusPreset(obj(style["border"])["radius"]),
    background: colour(attrs["backgroundColor"], color["background"], presetColor, missing),
    textColor: colour(attrs["textColor"], color["text"], presetColor, missing),
  };
  return { style: sanitizeBlockStyleProp(raw), unresolvedColors: missing.count };
}
