// SPDX-License-Identifier: MIT
import { isSafeCssColor, isSafeCssFontStack, THEME_CUSTOMIZE_SCHEMA, WEIGHT_PRESETS } from "../../themes/theme-customize.js";
import type { SiteExport, SiteMenu, SitePresetSize } from "./site-export.js";

/**
 * Turns the WordPress theme's styles from `site.json` into Justflows
 * customizer values, header settings and font files to install. Pure: the
 * importer decides what to write. See docs/IMPORT-WORDPRESS.md#what-import-design-changes.
 *
 * Only plain values come across. A value WordPress computes in the browser
 * (`color-mix()`, `calc()`, `clamp()` without a fluid maximum) is left out,
 * so the customizer keeps its own; ranges are clamped to the customizer's.
 */

type Bucket = Record<string, string | number>;

export interface ImportedFontFace {
  family: string;
  weight: string;
  style: string;
  display: string;
  /** Package path, in `fonts/`. */
  path: string;
}

export interface SiteDesign {
  /** Customizer sections to merge into the active theme's mods. */
  mods: { colors: Bucket; typography: Bucket; headings: Bucket; spacing: Bucket; layout: Bucket };
  /** Names of the fonts set as body and heading font. */
  fonts: string[];
  /** Font files of those fonts, `.woff2` or `.woff`. */
  fontFaces: ImportedFontFace[];
  /** Block themes: what the WordPress header showed; null for classic themes or no header. */
  header: { showLogo: boolean; showTitle: boolean; menuKey: string | null; background: string } | null;
  /** Block themes: the footer markup, to map to blocks. */
  footer: string | null;
  /** Menu keys shown in the header and footer locations. */
  menus: { header: string | null; footer: string | null };
  classic: boolean;
}

const ORIGIN_RANK: Record<string, number> = { custom: 3, theme: 2, default: 1 };

/** Presets by slug, the most specific origin (custom over theme over default) winning. */
function bySlug<T extends { slug: string; origin: string }>(items: T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const item of items) {
    if (!item.slug) continue;
    const held = out.get(item.slug);
    if (!held || (ORIGIN_RANK[item.origin] ?? 0) >= (ORIGIN_RANK[held.origin] ?? 0)) out.set(item.slug, item);
  }
  return out;
}

/** The preset slug a value refers to: `var(--wp--preset--color--base)` or `var:preset|color|base`. */
export function presetRef(value: string, kind: "color" | "font-family" | "font-size" | "spacing"): string | null {
  const css = new RegExp(`^var\\(--wp--preset--${kind}--([a-z0-9-]+)\\)$`, "i").exec(value.trim());
  if (css) return css[1]!.toLowerCase();
  const short = new RegExp(`^var:preset\\|${kind}\\|([a-z0-9-]+)$`, "i").exec(value.trim());
  return short ? short[1]!.toLowerCase() : null;
}

const PLAIN_COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\([0-9.,%\s/]{1,60}\)|hsla?\([0-9.,%\sdeg/]{1,60}\)|white|black)$/i;

/** A colour as a plain CSS value: presets resolved, keywords such as `currentColor` and computed values refused. */
export function colorResolver(site: SiteExport): (value: unknown) => string | null {
  const palette = bySlug(site.styles.palette ?? []);
  const resolve = (value: unknown, depth = 0): string | null => {
    if (typeof value !== "string" || depth > 3) return null;
    const slug = presetRef(value, "color");
    if (slug) return resolve(palette.get(slug)?.color, depth + 1);
    const trimmed = value.trim();
    return PLAIN_COLOR.test(trimmed) && isSafeCssColor(trimmed) ? trimmed.toLowerCase() : null;
  };
  return resolve;
}

/** `#rrggbb` → [r, g, b]; also `#rgb` and `rgb()`. Null for anything else. */
export function parseRgb(value: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value);
  if (hex) {
    const digits = hex[1]!;
    if (digits.length === 3 || digits.length === 4) return [0, 1, 2].map((i) => parseInt(digits[i]! + digits[i]!, 16)) as [number, number, number];
    if (digits.length === 6 || digits.length === 8) return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as [number, number, number];
    return null;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])].map((n) => Math.min(255, n)) as [number, number, number];
  if (/^white$/i.test(value)) return [255, 255, 255];
  if (/^black$/i.test(value)) return [0, 0, 0];
  return null;
}

const toHex = (rgb: number[]) => `#${rgb.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("")}`;

/** `a` mixed with `b`: weight 0 is all `a`, 1 is all `b`. */
export function mix(a: string, b: string, weight: number): string | null {
  const x = parseRgb(a);
  const y = parseRgb(b);
  if (!x || !y) return null;
  return toHex(x.map((n, i) => n + (y[i]! - n) * weight));
}

function luminance(color: string): number | null {
  const rgb = parseRgb(color);
  if (!rgb) return null;
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

/** A length in px: `16px`, `1rem`/`1em` (16 px each). Null for `vw`, `%`, `calc()`… */
export function lengthPx(value: unknown, base = 16): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const match = /^(-?\d*\.?\d+)(px|rem|em)$/i.exec(value.trim());
  if (!match) return null;
  const n = Number(match[1]);
  return match[2]!.toLowerCase() === "px" ? n : n * base;
}

/** A font size in px from a value or a preset, using a fluid size's largest value. */
export function fontSizeResolver(site: SiteExport): (value: unknown) => number | null {
  const sizes = bySlug(site.styles.fontSizes ?? []);
  return (value) => {
    if (typeof value !== "string") return null;
    const slug = presetRef(value, "font-size");
    const preset: SitePresetSize | undefined = slug ? sizes.get(slug) : undefined;
    if (slug && !preset) return null;
    if (preset) {
      const fluid = typeof preset.fluid === "object" ? preset.fluid : null;
      return lengthPx(fluid?.max) ?? lengthPx(preset.size) ?? lengthPx(/,\s*([^,()]+)\)$/.exec(preset.size)?.[1]);
    }
    return lengthPx(value) ?? lengthPx(/^clamp\(.*,\s*([^,()]+)\)$/.exec(value.trim())?.[1]);
  };
}

/** The font a value names: a preset's stack and name, or a plain stack. */
export function fontResolver(site: SiteExport): (value: unknown) => { stack: string; name: string; slug: string | null } | null {
  const families = bySlug(site.styles.fontFamilies ?? []);
  return (value) => {
    if (typeof value !== "string" || !value.trim() || /^inherit$/i.test(value.trim())) return null;
    const slug = presetRef(value, "font-family");
    if (slug) {
      const family = families.get(slug);
      if (!family) return null;
      const stack = family.fontFamily.trim();
      if (!isSafeCssFontStack(stack)) return null;
      return { stack, name: family.name || firstFamily(stack), slug };
    }
    const stack = value.trim();
    return isSafeCssFontStack(stack) ? { stack, name: firstFamily(stack), slug: null } : null;
  };
}

function firstFamily(stack: string): string {
  return (stack.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

function control(section: string, key: string): { min: number; max: number; step: number } {
  const found = THEME_CUSTOMIZE_SCHEMA[section]?.controls[key];
  return { min: found?.min ?? -1e6, max: found?.max ?? 1e6, step: found?.step ?? 1 };
}

/** Clamp to a customizer range and round to its step. */
function fit(section: string, key: string, value: number): number {
  const { min, max, step } = control(section, key);
  const stepped = Math.round(value / step) * step;
  /** `|| 0` turns -0 into 0. */
  return Math.round(Math.min(max, Math.max(min, stepped)) * 1000) / 1000 || 0;
}

function nested(source: unknown, ...path: string[]): unknown {
  let at = source;
  for (const key of path) {
    if (!at || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}

/** Location slugs and labels that mean the header or the footer. */
const HEADER_LOCATION = /header|primary|main|top|menu-1/i;
const FOOTER_LOCATION = /footer|bottom/i;

/** Which menu sat in the header and which in the footer. */
export function menuLocations(menus: SiteMenu[]): { header: string | null; footer: string | null } {
  const find = (pattern: RegExp) =>
    menus.find((menu) => menu.locations.some((location) => pattern.test(location.slug) || pattern.test(location.label)))?.key ?? null;
  const footer = find(FOOTER_LOCATION);
  const header =
    menus.find((menu) => menu.key !== footer && menu.locations.some((location) => HEADER_LOCATION.test(location.slug) || HEADER_LOCATION.test(location.label)))?.key ?? null;
  return { header, footer };
}

/** The first `justflowsMenu` of a navigation block in some block markup. */
function navigationMenuKey(markup: string): string | null {
  for (const match of markup.matchAll(/<!--\s+wp:navigation\s+(\{.*?\})\s+\/?-->/g)) {
    try {
      const attrs = JSON.parse(match[1]!) as { justflowsMenu?: unknown };
      if (typeof attrs.justflowsMenu === "string" && attrs.justflowsMenu) return attrs.justflowsMenu;
    } catch {
      /** Not JSON; try the next block. */
    }
  }
  return null;
}

/** The background of the header's outermost block, when it sets one. */
function headerBackground(markup: string, color: (value: unknown) => string | null): string {
  const first = /<!--\s+wp:([a-z0-9/-]+)\s+(\{.*?\})\s+\/?-->/s.exec(markup);
  if (!first) return "";
  try {
    const attrs = JSON.parse(first[2]!) as Record<string, unknown>;
    const slug = typeof attrs["backgroundColor"] === "string" ? `var:preset|color|${attrs["backgroundColor"] as string}` : nested(attrs, "style", "color", "background");
    return color(slug) ?? "";
  } catch {
    return "";
  }
}

/** Snap a CSS font weight to the nearest weight the customizer offers. */
function weight(value: unknown): string | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{3}$/.test(value.trim()) ? Number(value) : /^bold$/i.test(String(value)) ? 700 : null;
  if (n == null) return null;
  const options = WEIGHT_PRESETS.map((option) => Number(option.value));
  const nearest = options.reduce((best, option) => (Math.abs(option - n) < Math.abs(best - n) ? option : best), options[0]!);
  return String(nearest);
}

/** Classic theme mods that name colours or fonts: keys vary per theme, so they are matched by name. */
function classicValue(mods: Record<string, unknown>, pattern: RegExp): string | null {
  for (const [key, value] of Object.entries(mods)) {
    if (pattern.test(key) && typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function designFromSite(site: SiteExport): SiteDesign {
  const color = colorResolver(site);
  const fontSize = fontSizeResolver(site);
  const font = fontResolver(site);
  const global = site.styles.global ?? {};
  const classic = site.theme.blockTheme !== true;
  const classicMods = site.classic?.themeMods ?? {};
  const design: SiteDesign = {
    mods: { colors: {}, typography: {}, headings: {}, spacing: {}, layout: {} },
    fonts: [],
    fontFaces: [],
    header: null,
    footer: null,
    menus: menuLocations(site.menus),
    classic,
  };
  const { colors, typography, headings, spacing, layout } = design.mods;

  /* ------------------------------- colours -------------------------------- */
  const hexMod = (pattern: RegExp) => {
    const raw = classicValue(classicMods, pattern);
    return raw ? color(/^[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(raw) ? `#${raw}` : raw) : null;
  };
  const bg = color(nested(global, "color", "background")) ?? (classic ? hexMod(/^background_color$/) : null);
  const text = color(nested(global, "color", "text")) ?? (classic ? hexMod(/(?:^|_)text_?colou?r$|^body_text_colou?r$/) : null);
  /**
   * A classic theme styles buttons and links in its own CSS; the global
   * styles WordPress reports for them are core's defaults (the #32373c
   * button), not the site's, so they are left out.
   */
  const button = classic ? null : color(nested(global, "elements", "button", "color", "background"));
  const link = classic ? null : color(nested(global, "elements", "link", "color", "text"));
  const custom = (site.styles.palette ?? []).find((entry) => entry.origin === "custom" && color(entry.color));
  const classicPrimary = classic ? hexMod(/(?:primary|accent|link|brand).*colou?r|colou?r.*(?:primary|accent|link|brand)/) : null;
  /** A button the same colour as the text says nothing about the brand; the link or a colour of your own does. */
  const primary =
    classicPrimary ??
    (button && button !== text ? button : null) ??
    (link && link !== text ? link : null) ??
    (custom ? color(custom.color) : null) ??
    button;
  if (bg) colors["--color-bg"] = bg;
  if (text) colors["--color-text"] = text;
  if (primary) {
    colors["--color-primary"] = primary;
    const hover = classic ? null : color(nested(global, "elements", "button", ":hover", "color", "background"));
    const dark = (luminance(primary) ?? 1) < 0.25;
    const derived = hover && hover !== primary ? hover : mix(primary, dark ? "#ffffff" : "#000000", dark ? 0.2 : 0.15);
    if (derived) colors["--color-primary-hover"] = derived;
  }
  if (bg && text) {
    const surface = mix(bg, text, 0.04);
    const muted = mix(text, bg, 0.4);
    const border = mix(bg, text, 0.15);
    if (surface) colors["--color-surface"] = surface;
    if (muted) colors["--color-muted"] = muted;
    if (border) colors["--color-border"] = border;
  }

  /* ------------------------------ typography ------------------------------ */
  const classicFont = (pattern: RegExp) => {
    const raw = classicValue(classicMods, pattern);
    return raw ? font(raw) : null;
  };
  const body = font(nested(global, "typography", "fontFamily")) ?? (classic ? classicFont(/(?:body|base|text).*font|font.*(?:body|base)/) : null);
  const heading =
    font(nested(global, "elements", "heading", "typography", "fontFamily")) ??
    font(nested(global, "elements", "h1", "typography", "fontFamily")) ??
    (classic ? classicFont(/(?:heading|header|title).*font|font.*(?:heading|header)/) : null);
  if (body) typography["--font-sans"] = body.stack;
  if (heading) headings["--font-heading"] = heading.stack;
  else if (body) headings["--font-heading"] = body.stack;
  const used = [body, heading].filter((item): item is NonNullable<typeof item> => !!item);
  design.fonts = [...new Set(used.map((item) => item.name).filter(Boolean))];
  const families = new Map((site.styles.fontFamilies ?? []).map((family) => [family.slug, family]));
  const seen = new Set<string>();
  for (const item of used) {
    const family = item.slug ? families.get(item.slug) : undefined;
    if (!family || seen.has(family.slug)) continue;
    seen.add(family.slug);
    for (const face of family.fontFace) {
      const path = face.src.find((src) => /^fonts\/[^/]+\.woff2$/i.test(src)) ?? face.src.find((src) => /^fonts\/[^/]+\.woff$/i.test(src));
      if (!path) continue;
      design.fontFaces.push({ family: face.fontFamily || firstFamily(family.fontFamily), weight: face.fontWeight, style: face.fontStyle || "normal", display: face.fontDisplay || "swap", path });
    }
  }

  const base = fontSize(nested(global, "typography", "fontSize"));
  if (base) typography["baseFontSize"] = fit("typography", "baseFontSize", base);
  const basePx = base ?? 16;
  const headingType = nested(global, "elements", "heading", "typography");
  const headingWeight = weight(nested(headingType, "fontWeight"));
  if (headingWeight) headings["--heading-weight"] = headingWeight;
  const lineHeight = Number(nested(headingType, "lineHeight"));
  if (Number.isFinite(lineHeight) && lineHeight > 0) headings["--heading-line"] = fit("headings", "--heading-line", lineHeight);
  const tracking = nested(headingType, "letterSpacing");
  if (typeof tracking === "string") {
    const em = /^(-?\d*\.?\d+)em$/i.exec(tracking.trim());
    const px = lengthPx(tracking);
    const value = em ? Number(em[1]) : px != null ? px / basePx : null;
    if (value != null) headings["--heading-tracking"] = fit("headings", "--heading-tracking", value);
  }
  for (const level of ["h1", "h2", "h3"] as const) {
    const size = fontSize(nested(global, "elements", level, "typography", "fontSize"));
    if (size) headings[`--${level}-size`] = fit("headings", `--${level}-size`, size / 16);
  }

  /* ------------------------------- spacing -------------------------------- */
  const gap = lengthPx(nested(global, "spacing", "blockGap"));
  if (gap != null) spacing["--block-gap"] = fit("spacing", "--block-gap", gap / 16);

  /* -------------------------------- layout -------------------------------- */
  const content = lengthPx(site.styles.layout?.contentSize ?? null);
  const wide = lengthPx(site.styles.layout?.wideSize ?? null);
  if (content) layout["contentWidth"] = fit("layout", "contentWidth", content);
  if (wide) layout["--max-width-wide"] = fit("layout", "--max-width-wide", wide);

  /* --------------------------- header and footer -------------------------- */
  const header = site.templates?.header;
  if (!classic && header) {
    design.header = {
      showLogo: /<!--\s+wp:site-logo\b/.test(header),
      showTitle: /<!--\s+wp:site-title\b/.test(header),
      menuKey: navigationMenuKey(header) ?? design.menus.header,
      background: headerBackground(header, color),
    };
    if (design.header.menuKey) design.menus.header = design.header.menuKey;
  }
  const footer = site.templates?.footer;
  if (!classic && footer && footer.trim()) {
    design.footer = footer;
    design.menus.footer ??= navigationMenuKey(footer);
  }
  return design;
}

/** Marks the `@font-face` rules the importer wrote into Additional CSS, so a later import replaces them. */
const FONT_CSS_START = "/* Fonts imported from WordPress */";
const FONT_CSS_END = "/* End of fonts imported from WordPress */";

/** `@font-face` rules for installed font files. Values that could break out of the rule are left out. */
export function fontFaceCss(faces: { family: string; weight: string; style: string; display: string; url: string }[]): string {
  const rules: string[] = [];
  for (const face of faces) {
    const family = face.family.replace(/^["']|["']$/g, "");
    if (!/^[A-Za-z0-9 _-]{1,100}$/.test(family) || !/^\/[A-Za-z0-9/_.-]{1,300}$/.test(face.url)) continue;
    const weight = /^\d{3}(?: \d{3})?$|^(?:normal|bold)$/.test(face.weight) ? face.weight : "400";
    const style = /^(?:normal|italic|oblique)$/.test(face.style) ? face.style : "normal";
    const display = /^(?:auto|block|swap|fallback|optional)$/.test(face.display) ? face.display : "swap";
    const format = face.url.toLowerCase().endsWith(".woff2") ? "woff2" : "woff";
    rules.push(`@font-face {\n  font-family: "${family}";\n  src: url("${face.url}") format("${format}");\n  font-weight: ${weight};\n  font-style: ${style};\n  font-display: ${display};\n}`);
  }
  return rules.length ? `${FONT_CSS_START}\n${rules.join("\n")}\n${FONT_CSS_END}` : "";
}

/** Additional CSS with the imported font block replaced (or added, or removed when `fonts` is empty). */
export function withImportedFontCss(current: string, fonts: string): string {
  const start = current.indexOf(FONT_CSS_START);
  const end = start >= 0 ? current.indexOf(FONT_CSS_END, start) : -1;
  const rest = start >= 0 && end >= 0 ? (current.slice(0, start) + current.slice(end + FONT_CSS_END.length)).trim() : current.trim();
  return [fonts, rest].filter(Boolean).join("\n\n");
}
