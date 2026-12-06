// SPDX-License-Identifier: MIT

/**
 * Make a plugin's admin app look like the admin around it: the same colour
 * tokens, typeface and light/dark scheme, compact sections when it sits in the
 * entry sidebar, and the same collapsible sections the admin's own settings
 * use. Plain DOM, no framework, so any plugin app can call it.
 */

/** Admin design tokens a plugin app can read as CSS variables. */
export const ADMIN_DESIGN_TOKENS = [
  "--jf-bg",
  "--jf-surface",
  "--jf-surface-2",
  "--jf-surface-3",
  "--jf-border",
  "--jf-border-strong",
  "--jf-control-border",
  "--jf-text",
  "--jf-text-2",
  "--jf-text-3",
  "--jf-accent",
  "--jf-accent-hover",
  "--jf-accent-soft",
  "--jf-accent-contrast",
  "--jf-success",
  "--jf-success-soft",
  "--jf-warning",
  "--jf-warning-soft",
  "--jf-danger",
  "--jf-danger-soft",
  "--jf-danger-border",
  "--jf-radius-sm",
  "--jf-radius",
  "--jf-radius-lg",
  "--jf-shadow-sm",
  "--jf-shadow",
  "--jf-ring",
  "--jf-font",
  "--jf-font-mono",
] as const;

/** Where the host shows the app: a full admin page, the narrow entry sidebar beside the canvas, or a Home card. */
export type AdminSurface = "page" | "sidebar" | "card";

const STYLE_ID = "jf-admin-bridge-styles";
const FONT_STYLE_ID = "jf-admin-bridge-fonts";

/**
 * Copy the admin's tokens, typeface (its `@font-face` rules included) and
 * scheme into this document. `theme` is the context's `"light"`, `"dark"`
 * or `""` (follow the system). Call again when the context changes. Does
 * nothing when the parent cannot be read (another origin, or no parent).
 */
export function syncHostDesign(theme?: string): void {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") root.setAttribute("data-jf-theme", theme);
  else if (theme === "") root.removeAttribute("data-jf-theme");
  let parent: Document | null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a page opened on its own has no usable parent
    parent = window.parent && window.parent !== window ? window.parent.document : null;
  } catch {
    parent = null;
  }
  if (!parent) return;
  try {
    if (theme === undefined) {
      const hostTheme = parent.documentElement.getAttribute("data-jf-theme");
      if (hostTheme) root.setAttribute("data-jf-theme", hostTheme);
    }
    const hostRoot = getComputedStyle(parent.documentElement);
    /**
     * Match the admin's resolved colour scheme. "System" leaves `data-jf-theme`
     * unset, and a frame whose scheme differs from its page gets an opaque
     * white canvas from the browser behind its transparent body.
     */
    if (hostRoot.colorScheme) root.style.colorScheme = hostRoot.colorScheme;
    for (const name of ADMIN_DESIGN_TOKENS) {
      const value = hostRoot.getPropertyValue(name).trim();
      if (value) root.style.setProperty(name, value);
    }
    const hostBody = getComputedStyle(parent.body);
    document.body.style.fontFamily = hostBody.fontFamily;
    document.body.style.fontSize = hostBody.fontSize;
    document.body.style.lineHeight = hostBody.lineHeight;
    document.body.style.color = hostBody.color;
    copyFontFaces(parent);
  } catch {
    /** The frame keeps its own tokens. */
  }
}

/** Fonts load per document: bring the admin's `@font-face` rules along so text uses the same typeface. */
function copyFontFaces(parent: Document): void {
  if (document.getElementById(FONT_STYLE_ID)) return;
  const rules: string[] = [];
  for (const sheet of Array.from(parent.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(list)) {
      /** Rules come from the parent window, so `instanceof` would not match; the rule text does. */
      if (rule.cssText.startsWith("@font-face")) {
        rules.push(resolveUrls(rule.cssText, sheet.href ?? parent.baseURI));
      }
    }
  }
  if (rules.length === 0) return;
  const style = document.createElement("style");
  style.id = FONT_STYLE_ID;
  style.textContent = rules.join("\n");
  document.head.append(style);
}

/** Make `url(...)` in a copied rule absolute, so it resolves from this document too. */
function resolveUrls(cssText: string, base: string): string {
  return cssText.replace(/url\((['"]?)([^'")]+)\1\)/g, (match, quote: string, url: string) => {
    try {
      return `url(${quote}${new URL(url, base).href}${quote})`;
    } catch {
      return match;
    }
  });
}

/**
 * Mark where the host shows the app (`data-jf-surface` on the root element)
 * and add the shared styles: compact spacing in the sidebar, and the
 * collapsible sections from `accordionSection`.
 */
export function applySurface(surface: AdminSurface | undefined): void {
  document.documentElement.setAttribute("data-jf-surface", surface === "sidebar" || surface === "card" ? surface : "page");
  ensureStyles();
}

/** Whether the host shows this app in the narrow entry sidebar. */
export function inSidebar(): boolean {
  return document.documentElement.getAttribute("data-jf-surface") === "sidebar";
}

/**
 * One collapsible section, like the admin's own settings sections: a title
 * row that opens and closes it, and a body to fill. `summary` shows next to
 * the title while closed. `onToggle` lets the app remember which sections
 * are open when it renders again.
 */
export function accordionSection(options: {
  title: string;
  open?: boolean;
  summary?: string;
  onToggle?: (open: boolean) => void;
}): { section: HTMLElement; body: HTMLElement } {
  ensureStyles();
  const id = `jf-acc-${Math.random().toString(36).slice(2, 10)}`;
  const section = document.createElement("section");
  section.className = "jf-acc";
  const heading = document.createElement("h3");
  heading.className = "jf-acc__heading";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "jf-acc__toggle";
  toggle.setAttribute("aria-controls", id);
  const title = document.createElement("span");
  title.className = "jf-acc__title";
  title.textContent = options.title;
  const summary = document.createElement("span");
  summary.className = "jf-acc__summary";
  summary.textContent = options.summary ?? "";
  const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chevron.setAttribute("viewBox", "0 0 24 24");
  chevron.setAttribute("aria-hidden", "true");
  chevron.setAttribute("class", "jf-acc__chevron");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m6 9 6 6 6-6");
  chevron.append(path);
  toggle.append(title, summary, chevron);
  heading.append(toggle);
  const body = document.createElement("div");
  body.className = "jf-acc__body";
  body.id = id;
  section.append(heading, body);

  const set = (open: boolean) => {
    toggle.setAttribute("aria-expanded", String(open));
    section.classList.toggle("jf-acc--open", open);
    body.hidden = !open;
    summary.hidden = open || !options.summary;
  };
  set(options.open === true);
  toggle.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    set(open);
    options.onToggle?.(open);
  });
  return { section, body };
}

/**
 * Remembers which sections are open across re-renders, so an app that
 * rebuilds its DOM on every change does not close what the user opened.
 * The first section starts open unless told otherwise.
 */
export function createAccordionMemory(initiallyOpen: readonly string[] = []): {
  isOpen: (id: string, index: number) => boolean;
  toggled: (id: string) => (open: boolean) => void;
} {
  const open = new Set(initiallyOpen);
  const seen = new Set<string>();
  return {
    isOpen(id, index) {
      if (!seen.has(id)) {
        seen.add(id);
        if (index === 0 && initiallyOpen.length === 0) open.add(id);
      }
      return open.has(id);
    },
    toggled(id) {
      return (value) => {
        if (value) open.add(id);
        else open.delete(id);
      };
    },
  };
}

/** What a Home card shows: one number, a line about it, and an optional small chart. */
export interface HomeCardOptions {
  /** The number, already formatted: `"412"`, `"€214.50"`. */
  value: string;
  /** One short line under it: `"+18% vs last Tuesday"`, `"Next: Bread class, Thu 10:00"`. */
  note?: string;
  /** Colours the note: `up` green, `down` red, `neutral` (default) muted. */
  tone?: "up" | "down" | "neutral";
  /** Recent values, oldest first, drawn as a line (`chart: "line"`, the default) or bars. */
  series?: readonly number[];
  chart?: "line" | "bars";
  /** Read after the visible text by screen readers, such as "Open Analytics". */
  label: string;
  /** Runs when the card is chosen, usually `bridge.navigate(...)` to the plugin's page. */
  onOpen: () => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function svg(tag: string, attrs: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

/** A small chart of `series` in a 200×34 box; nothing when there are fewer than two values. */
function homeChart(series: readonly number[], kind: "line" | "bars"): SVGElement | null {
  const values = series.filter((value) => Number.isFinite(value));
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const chart = svg("svg", { viewBox: "0 0 200 34", preserveAspectRatio: "none", class: "jf-homecard__chart", "aria-hidden": "true" });
  if (kind === "bars") {
    const step = 200 / values.length;
    values.forEach((value, index) => {
      const height = Math.max(2, (value / max) * 32);
      chart.append(svg("rect", { x: String(index * step + step * 0.15), y: String(34 - height), width: String(step * 0.7), height: String(height), rx: "2", class: "jf-homecard__bar" }));
    });
    return chart;
  }
  const points = values.map((value, index) => `${((index / (values.length - 1)) * 200).toFixed(1)} ${(32 - (value / max) * 28).toFixed(1)}`);
  chart.append(
    svg("path", { d: `M${points.join(" L")} L200 34 L0 34Z`, class: "jf-homecard__area" }),
    svg("path", { d: `M${points.join(" L")}`, class: "jf-homecard__line" }),
  );
  return chart;
}

/**
 * The summary a plugin shows in its Home card (`dashboardPanels`): one big
 * number, a note, and a small chart, the same in every plugin. The host draws
 * the card around it with the panel's title; the whole summary is one button
 * that opens the plugin. Call `applySurface(context.surface)` first.
 */
export function homeCard(options: HomeCardOptions): HTMLElement {
  ensureStyles();
  const button = document.createElement("button");
  button.type = "button";
  button.className = "jf-homecard";
  const value = document.createElement("span");
  value.className = "jf-homecard__value";
  value.textContent = options.value;
  button.append(value);
  if (options.note) {
    const note = document.createElement("span");
    note.className = `jf-homecard__note jf-homecard__note--${options.tone ?? "neutral"}`;
    note.textContent = options.note;
    button.append(note);
  }
  const chart = options.series ? homeChart(options.series, options.chart ?? "line") : null;
  if (chart) button.append(chart);
  const label = document.createElement("span");
  label.className = "jf-homecard__sr";
  label.textContent = options.label;
  button.append(label);
  button.addEventListener("click", () => {
    options.onOpen();
  });
  return button;
}

/** A quiet line in place of the number, when there is nothing to count yet or the viewer may not see it. */
export function homeCardMessage(text: string): HTMLElement {
  ensureStyles();
  const message = document.createElement("p");
  message.className = "jf-homecard__message";
  message.textContent = text;
  return message;
}

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = SHARED_CSS;
  document.head.append(style);
}

/**
 * Matches the admin's own collapsible sections; tokens fall back to the light
 * admin values. In the sidebar the collapsible row is the only structure:
 * the shared admin classes plugins use for cards and stacks lose their
 * padding, borders and backgrounds there, so nothing becomes a box in a box.
 */
const SHARED_CSS = `
html[data-jf-surface="sidebar"], html[data-jf-surface="sidebar"] body { margin: 0; padding: 0; background: transparent; }
html[data-jf-surface="sidebar"] .jf-stack { padding: 0; }
html[data-jf-surface="sidebar"] .jf-card { border: 0; border-radius: 0; background: transparent; box-shadow: none; overflow: visible; }
html[data-jf-surface="sidebar"] .jf-card__head { padding: 0 0 0.5rem; border: 0; background: transparent; }
html[data-jf-surface="sidebar"] .jf-card__body { padding: 0; }
html[data-jf-surface="sidebar"] .jf-input, html[data-jf-surface="sidebar"] select, html[data-jf-surface="sidebar"] textarea { width: 100%; max-width: none; }
.jf-acc { border-bottom: 1px solid var(--jf-border, #e3e6ec); }
.jf-acc__heading { margin: 0; font: inherit; }
.jf-acc__toggle { display: flex; align-items: center; gap: 0.5rem; width: 100%; padding: 0.75rem 0.25rem; border: 0; background: transparent; color: var(--jf-text, #14161c); font: inherit; font-size: 0.875rem; font-weight: 600; text-align: left; cursor: pointer; }
.jf-acc__toggle:focus-visible { outline: none; box-shadow: var(--jf-ring, 0 0 0 3px rgba(79, 70, 229, 0.22)); border-radius: var(--jf-radius-sm, 8px); }
.jf-acc__title { flex: 1; min-width: 0; }
.jf-acc__summary { max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 400; font-size: 0.8rem; color: var(--jf-text-3, #646b7a); }
.jf-acc__chevron { width: 16px; height: 16px; flex-shrink: 0; fill: none; stroke: var(--jf-text-3, #646b7a); stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; transition: transform 0.15s ease; }
.jf-acc--open .jf-acc__chevron { transform: rotate(180deg); }
.jf-acc__body { display: flex; flex-direction: column; gap: 0.85rem; padding: 0 0.25rem 1rem; }
.jf-acc__body[hidden] { display: none; }
@media (prefers-reduced-motion: reduce) { .jf-acc__chevron { transition: none; } }
html[data-jf-surface="card"], html[data-jf-surface="card"] body { margin: 0; padding: 0; background: transparent; }
html[data-jf-surface="card"] .jf-stack { padding: 0; }
.jf-homecard { display: grid; gap: 0.15rem; width: 100%; padding: 0; border: 0; border-radius: var(--jf-radius-sm, 8px); background: transparent; color: var(--jf-text, #14161c); font: inherit; text-align: left; cursor: pointer; }
.jf-homecard:focus-visible { outline: none; box-shadow: var(--jf-ring, 0 0 0 3px rgba(79, 70, 229, 0.22)); }
.jf-homecard__value { font-size: 1.6rem; font-weight: 650; line-height: 1.2; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
.jf-homecard:hover .jf-homecard__value { color: var(--jf-accent, #4f46e5); }
.jf-homecard__note { font-size: 0.8rem; color: var(--jf-text-3, #646b7a); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jf-homecard__note--up { color: var(--jf-success, #15803d); }
.jf-homecard__note--down { color: var(--jf-danger, #dc2626); }
.jf-homecard__chart { display: block; width: 100%; height: 34px; margin-top: 0.45rem; }
.jf-homecard__area { fill: var(--jf-accent-soft, #eef2ff); }
.jf-homecard__line { fill: none; stroke: var(--jf-accent, #4f46e5); stroke-width: 1.6; vector-effect: non-scaling-stroke; }
.jf-homecard__bar { fill: var(--jf-accent, #4f46e5); opacity: 0.75; }
.jf-homecard__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.jf-homecard__message { margin: 0; font-size: 0.85rem; color: var(--jf-text-2, #545b6a); }
`;
