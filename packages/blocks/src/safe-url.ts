import { escapeHtml, safeMediaSrc, sanitizeMediaSrc } from "@justflows/sdk";

/** Shared with plugin blocks through the SDK, so both escape and filter media URLs the same way. */
export { escapeHtml as esc, safeMediaSrc, sanitizeMediaSrc };

const esc = escapeHtml;

const UNSAFE_PROTOCOL = /^(javascript|data|vbscript):/i;

/** Strip unsafe URL schemes for storage (no HTML escaping). */
export function sanitizeHref(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "#";
  // Same-page fragments are navigation targets, never executable URL schemes.
  if (trimmed.startsWith("#") && !/[\u0000-\u001f\u007f]/.test(trimmed)) return trimmed;

  /**
   * Browsers drop tabs and newlines from a URL and read a backslash as a
   * slash, so `/\host` and `/<tab>/host` are links to another site, not paths.
   */
  if (trimmed.startsWith("/")) {
    return /^[/\\]{2}/.test(trimmed.replace(/[\t\n\r]/g, "")) ? "#" : trimmed;
  }

  if (UNSAFE_PROTOCOL.test(trimmed)) return "#";

  // Match the scheme without requiring "//", so mailto: — which is on the
  // allowlist but has no authority component — is not silently rewritten to "#".
  // Anything not explicitly allowed still falls through to the default deny.
  const match = trimmed.match(/^([a-z][a-z0-9+.-]*):/i);
  if (match) {
    const protocol = match[1]!.toLowerCase();
    if (protocol === "http" || protocol === "https" || protocol === "mailto") {
      return trimmed;
    }
    return "#";
  }

  return "#";
}

/**
 * A media URL for inside CSS `url("…")`: filtered like any media source, with
 * the characters that could end the string or the `url()` percent-encoded,
 * then HTML-escaped for the `style` attribute.
 */
export function cssUrlValue(url: string): string {
  return esc(
    sanitizeMediaSrc(url).replace(/["'()\\\s]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`),
  );
}

/** Return a safe href for use in rendered anchors, or "#" if unsafe. */
export function safeHref(url: string): string {
  const safe = sanitizeHref(url);
  return safe === "#" ? "#" : esc(safe);
}
