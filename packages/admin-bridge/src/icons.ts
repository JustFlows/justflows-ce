// SPDX-License-Identifier: MIT

/**
 * The admin's line icons, one source for the admin itself and for plugin
 * admin apps: 24×24 outlines stroked with `currentColor`, so they follow the
 * text colour in light and dark. Plugin manifests (`adminMenu` icons,
 * `adminSection`, `adminActions`) can name one of these instead of an emoji.
 * Each value is the SVG's inner markup.
 */
export const ADMIN_ICONS = {
  home: "<path d=\"M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z\"></path>",
  file: "<path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"></path><path d=\"M14 3v5h5M9 13h6M9 17h4\"></path>",
  folder: "<path d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"></path>",
  box: "<path d=\"M21 8 12 3 3 8v8l9 5 9-5z\"></path><path d=\"m3 8 9 5 9-5M12 13v8\"></path>",
  tag: "<path d=\"M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z\"></path><circle cx=\"8\" cy=\"8\" r=\"1.5\"></circle>",
  image: "<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"></rect><circle cx=\"9\" cy=\"10\" r=\"2\"></circle><path d=\"m21 16-5-5-9 9\"></path>",
  chat: "<path d=\"M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z\"></path>",
  trash: "<path d=\"M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3\"></path>",
  bag: "<path d=\"M5 8h14l-1 12H6z\"></path><path d=\"M9 8V6a3 3 0 0 1 6 0v2\"></path>",
  brush: "<path d=\"M9.5 14.5 18 6a2.1 2.1 0 0 1 3 3l-8.5 8.5\"></path><path d=\"M9.5 14.5c-2 0-3.5 1.5-3.5 3.5 0 1.1-.9 2-2 2 1 .6 2.2 1 3.5 1a4 4 0 0 0 4-4c0-1-.4-1.9-1-2.5z\"></path>",
  sliders: "<path d=\"M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4\"></path>",
  layout: "<rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"></rect><path d=\"M3 9h18M9 9v12\"></path>",
  user: "<circle cx=\"12\" cy=\"8\" r=\"4\"></circle><path d=\"M4 21a8 8 0 0 1 16 0\"></path>",
  users: "<circle cx=\"9\" cy=\"8\" r=\"3.5\"></circle><path d=\"M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6\"></path>",
  key: "<circle cx=\"8\" cy=\"15\" r=\"4\"></circle><path d=\"m11 12 9-9M17 6l3 3\"></path>",
  lock: "<rect x=\"4\" y=\"10\" width=\"16\" height=\"11\" rx=\"2\"></rect><path d=\"M8 10V7a4 4 0 0 1 8 0v3\"></path>",
  plug: "<path d=\"M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4\"></path>",
  grid: "<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"></rect><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"></rect><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"></rect><path d=\"M17.5 14v7M14 17.5h7\"></path>",
  wrench: "<path d=\"M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5a4 4 0 0 1-2-2zM14.5 6.5l3-3a4 4 0 0 0-3 3z\"></path>",
  pulse: "<path d=\"M3 12h4l3-7 4 14 3-7h4\"></path>",
  refresh: "<path d=\"M20 11a8 8 0 0 0-14.3-4.9L4 8\"></path><path d=\"M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16\"></path><path d=\"M20 20v-4h-4\"></path>",
  shield: "<path d=\"M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z\"></path><path d=\"m9 12 2 2 4-4\"></path>",
  server: "<rect x=\"3\" y=\"4\" width=\"18\" height=\"7\" rx=\"2\"></rect><rect x=\"3\" y=\"13\" width=\"18\" height=\"7\" rx=\"2\"></rect><path d=\"M7 7.5h.01M7 16.5h.01\"></path>",
  search: "<circle cx=\"11\" cy=\"11\" r=\"7\"></circle><path d=\"m20 20-3.5-3.5\"></path>",
  gauge: "<path d=\"M4 18a9 9 0 1 1 16 0\"></path><path d=\"m12 14 4-5\"></path>",
  list: "<path d=\"M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01\"></path>",
  puzzle: "<path d=\"M10 4a2 2 0 0 1 4 0v2h4a1 1 0 0 1 1 1v4h-2a2 2 0 0 0 0 4h2v4a1 1 0 0 1-1 1h-4v-2a2 2 0 0 0-4 0v2H6a1 1 0 0 1-1-1v-4h2a2 2 0 0 0 0-4H5V7a1 1 0 0 1 1-1h4z\"></path>",
  route: "<circle cx=\"6\" cy=\"19\" r=\"2\"></circle><circle cx=\"18\" cy=\"5\" r=\"2\"></circle><path d=\"M8 19h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8\"></path>",
  fingerprint: "<path d=\"M12 11v3a8 8 0 0 1-1.5 4.7M8 7.8A5 5 0 0 1 17 11v2M7 11v1a12 12 0 0 1-1 4.8M17 16.5a17 17 0 0 1-1 4M12 3a8 8 0 0 1 8 8M4 11a8 8 0 0 1 2.3-5.6\"></path>",
  code: "<path d=\"m8 7-5 5 5 5M16 7l5 5-5 5\"></path>",
  login: "<path d=\"M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l4-4-4-4M14 12H3\"></path>",
  history: "<path d=\"M3 12a9 9 0 1 0 3-6.7L3 8\"></path><path d=\"M3 3v5h5M12 7v5l3 2\"></path>",
  settings: "<circle cx=\"12\" cy=\"12\" r=\"3\"></circle><path d=\"M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z\"></path>",
  link: "<path d=\"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1\"></path>",
  phone: "<rect x=\"6\" y=\"2\" width=\"12\" height=\"20\" rx=\"2\"></rect><path d=\"M11 18h2\"></path>",
  redirect: "<path d=\"M4 20v-7a4 4 0 0 1 4-4h12M15 4l5 5-5 5\"></path>",
  mail: "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"></rect><path d=\"m3 7 9 6 9-6\"></path>",
  globe: "<circle cx=\"12\" cy=\"12\" r=\"9\"></circle><path d=\"M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18\"></path>",
  webhook: "<circle cx=\"12\" cy=\"6\" r=\"3\"></circle><circle cx=\"5\" cy=\"18\" r=\"3\"></circle><circle cx=\"19\" cy=\"18\" r=\"3\"></circle><path d=\"m10.5 8.6-4 6.8M13.5 8.6l4 6.8M8 18h8\"></path>",
  sparkles: "<path d=\"M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z\"></path>",
  cloud: "<path d=\"M7 18a5 5 0 0 1-.7-9.95A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z\"></path>",
  database: "<ellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"3\"></ellipse><path d=\"M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3\"></path>",
  building: "<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"1\"></rect><path d=\"M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3\"></path>",
  scale: "<path d=\"M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z\"></path>",
  forms: "<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"2\"></rect><path d=\"M8 8h8M8 12h8M8 16h5\"></path>",
  calendar: "<rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"></rect><path d=\"M3 10h18M8 3v4M16 3v4\"></path>",
  sun: "<circle cx=\"12\" cy=\"12\" r=\"4\"></circle><path d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"></path>",
  moon: "<path d=\"M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z\"></path>",
  monitor: "<rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2\"></rect><path d=\"M8 20h8M12 16v4\"></path>",
  logout: "<path d=\"M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M14 16l4-4-4-4M18 12H8\"></path>",
  menu: "<path d=\"M3 6h18M3 12h18M3 18h18\"></path>",
  sidebar: "<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"></rect><path d=\"M9 4v16\"></path>",
  plus: "<path d=\"M12 5v14M5 12h14\"></path>",
  check: "<path d=\"m5 12 5 5 9-10\"></path>",
  chevron: "<path d=\"m6 9 6 6 6-6\"></path>",
  chart: "<path d=\"M4 20V10M10 20V4M16 20v-7M22 20H2\"></path>",
  cookie: "<path d=\"M12 3a9 9 0 1 0 9 9 4 4 0 0 1-5-5 4 4 0 0 1-4-4z\"></path><path d=\"M8.5 9.5h.01M15.5 15.5h.01M10 15h.01\"></path>",
  truck: "<path d=\"M2 6h11v10H2zM13 10h4l4 4v2h-8\"></path><circle cx=\"6.5\" cy=\"17.5\" r=\"1.5\"></circle><circle cx=\"16.5\" cy=\"17.5\" r=\"1.5\"></circle>",
  card: "<rect x=\"2\" y=\"5\" width=\"20\" height=\"14\" rx=\"2\"></rect><path d=\"M2 10h20M6 15h4\"></path>",
  pin: "<path d=\"M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z\"></path><circle cx=\"12\" cy=\"9\" r=\"2.5\"></circle>",
  receipt: "<path d=\"M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6M9 16h3\"></path>",
  flask: "<path d=\"M9 3h6M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4A1.5 1.5 0 0 0 20 19l-6-10V3M7 15h10\"></path>",
  bolt: "<path d=\"M13 2 4 14h7l-1 8 9-12h-7z\"></path>",
  play: "<path d=\"m7 4 13 8-13 8z\"></path>",
  store: "<path d=\"M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M9 20v-6h6v6\"></path>",
  download: "<path d=\"M12 3v12M7 10l5 5 5-5M4 21h16\"></path>",
  percent: "<path d=\"M19 5 5 19\"></path><circle cx=\"7\" cy=\"7\" r=\"2.5\"></circle><circle cx=\"17\" cy=\"17\" r=\"2.5\"></circle>",
  inbox: "<path d=\"M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z\"></path>",
  pencil: "<path d=\"M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4\"></path>",
  bell: "<path d=\"M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0\"></path>",
  book: "<path d=\"M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h7\"></path>",
  clock: "<circle cx=\"12\" cy=\"12\" r=\"9\"></circle><path d=\"M12 7v5l3 2\"></path>",
  alert: "<path d=\"M12 3 2 20h20z\"></path><path d=\"M12 10v4M12 17h.01\"></path>",
  external: "<path d=\"M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5\"></path>",
} as const;

export type AdminIconName = keyof typeof ADMIN_ICONS;

/** Whether `value` names one of the admin's line icons. */
export function isAdminIconName(value: string): value is AdminIconName {
  return Object.prototype.hasOwnProperty.call(ADMIN_ICONS, value);
}

/**
 * Line icons for the emoji plugin manifests often use, so menus look the same
 * whatever a plugin declared. Keyed by the symbol, never by plugin.
 */
const ICON_FOR_SYMBOL: Record<string, AdminIconName> = {
  "📊": "chart", "📈": "chart", "📅": "calendar", "🗓": "calendar", "🗒": "list", "📋": "list", "👥": "users",
  "🧑‍🤝‍🧑": "users", "👤": "user", "✅": "check", "⏳": "clock", "🎟": "tag", "🏷": "tag", "🔖": "tag", "🛎": "bell",
  "📍": "pin", "🧰": "wrench", "🧪": "flask", "🛡": "shield", "🍪": "cookie", "🛍": "bag", "🛒": "bag", "🏪": "store",
  "📦": "box", "📥": "download", "🗂": "folder", "📁": "folder", "🧾": "receipt", "💳": "card", "🚚": "truck",
  "%": "percent", "💸": "receipt", "📧": "mail", "✉": "mail", "💬": "chat", "⚡": "bolt", "🔗": "link", "✎": "pencil",
  "▶": "play", "📝": "file", "🧱": "database", "🔎": "search", "🔍": "search", "🔌": "plug", "⚙": "settings",
  "🔒": "lock", "🔑": "key", "🌐": "globe", "📱": "phone", "🎨": "brush", "🖼": "image", "♻": "trash",
};

/** A few plain words plugins have used as icons. */
const ICON_FOR_WORD: Record<string, AdminIconName> = { files: "folder", forms: "forms" };

/** The line icon a declared icon stands for: a name, a known emoji (variation marks ignored), or a word; else `null`. */
export function lineIconFor(value: string): AdminIconName | null {
  if (isAdminIconName(value)) return value;
  const symbol = value.replace(/️/g, "").trim();
  return ICON_FOR_SYMBOL[symbol] ?? ICON_FOR_WORD[symbol.toLowerCase()] ?? null;
}

/**
 * The icon as SVG markup, for an app that writes HTML. Decorative: hidden from screen readers.
 * Only the bridge's own icon paths and a whole-number size reach the markup: an unknown name
 * gives an empty icon and a size that is not a positive number gives 18, also when a plain
 * JavaScript caller passes something else.
 */
export function iconMarkup(name: AdminIconName, size = 18): string {
  const paths = isAdminIconName(name) ? ADMIN_ICONS[name] : "";
  const px = Number.isFinite(size) && size > 0 && size <= 512 ? Math.round(size) : 18;
  return `<svg class="jf-icon" width="${String(px)}" height="${String(px)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
}

/** The icon as an element, for an app that builds the DOM. Decorative: hidden from screen readers. */
export function icon(name: AdminIconName, size = 18): SVGSVGElement {
  const holder = document.createElement("span");
  holder.innerHTML = iconMarkup(name, size);
  return holder.firstElementChild as SVGSVGElement;
}
