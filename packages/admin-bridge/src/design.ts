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

/** Where the host shows the app: a full admin page, or the narrow entry sidebar beside the canvas. */
export type AdminSurface = "page" | "sidebar";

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
  let parent: Document | null = null;
  try {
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
  document.documentElement.setAttribute("data-jf-surface", surface === "sidebar" ? "sidebar" : "page");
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
`;
