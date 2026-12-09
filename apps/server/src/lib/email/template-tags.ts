// SPDX-License-Identifier: MIT

/**
 * The `{{…}}` tags of an email template, found in one pass over the text.
 * Templates and preview values come from the admin and the management API,
 * so no pattern here may backtrack over the whole text: the regular
 * expressions this replaces could take quadratic time on input such as many
 * `{{#if a}}` without a `{{/if}}` (CodeQL js/polynomial-redos).
 */

/** Where a tag is in the text, and what it says. */
export interface TemplateTag {
  start: number;
  end: number;
  kind: "if" | "endif" | "var";
  /** The variable the tag names; empty for a plain `{{/if}}`. */
  key: string;
  /** Written exactly as the renderer acts on it: `{{#if key}}` without trailing space, `{{/if}}` alone. */
  exact: boolean;
}

/** Longer text between `{{` and `}}` is not a tag. */
const TAG_BODY_MAX = 100;
const TAG_KEY = /^[a-z0-9_]+$/i;

/** Read the text between `{{` and `}}`; null when it is not a tag. */
function readTag(body: string): Pick<TemplateTag, "kind" | "key" | "exact"> | null {
  if (body.length > TAG_BODY_MAX) return null;
  const head = body.slice(0, 3).toLowerCase();
  if (head === "#if" || head === "/if") {
    const rest = body.slice(3);
    const key = rest.trim();
    if (key && !TAG_KEY.test(key)) return null;
    if (head === "/if") return { kind: "endif", key, exact: rest === "" };
    if (!key || !/^\s/.test(rest)) return null;
    return { kind: "if", key, exact: rest.trimEnd() === rest };
  }
  const key = body.trim();
  return TAG_KEY.test(key) ? { kind: "var", key, exact: true } : null;
}

/**
 * Every tag in `source`, in order. A tag starts at the last `{{` before its
 * `}}`, so `{{{name}}` holds the tag `{{name}}`.
 */
export function templateTags(source: string): TemplateTag[] {
  const tags: TemplateTag[] = [];
  let open = -1;
  for (let index = 0; index < source.length - 1; index += 1) {
    if (source[index] === "{" && source[index + 1] === "{") {
      open = index;
    } else if (source[index] === "}" && source[index + 1] === "}" && open >= 0) {
      const tag = index - open - 2 <= TAG_BODY_MAX ? readTag(source.slice(open + 2, index)) : null;
      if (tag) tags.push({ start: open, end: index + 2, ...tag });
      open = -1;
      index += 1;
    }
  }
  return tags;
}

/**
 * `{{#if key}}…{{/if}}` keeps its text only when `show(key)` is true. Each
 * `if` pairs with the next `{{/if}}`; an `if` without one stays as written.
 */
export function applyConditions(source: string, show: (key: string) => boolean): string {
  const tags = templateTags(source);
  let out = "";
  let pos = 0;
  let close = -1;
  for (let index = 0; index < tags.length; index += 1) {
    const tag = tags[index]!;
    if (tag.kind !== "if" || !tag.exact) continue;
    if (close <= index) {
      close = index + 1;
      while (close < tags.length && !(tags[close]!.kind === "endif" && tags[close]!.exact)) close += 1;
    }
    if (close >= tags.length) break;
    out += source.slice(pos, tag.start) + (show(tag.key) ? source.slice(tag.end, tags[close]!.start) : "");
    pos = tags[close]!.end;
    index = close;
  }
  return out + source.slice(pos);
}

/** Replace each `{{ key }}` with `replace(key)`; the inserted text is not read again. */
export function replaceVariables(source: string, replace: (key: string) => string): string {
  let out = "";
  let pos = 0;
  for (const tag of templateTags(source)) {
    if (tag.kind !== "var") continue;
    out += source.slice(pos, tag.start) + replace(tag.key);
    pos = tag.end;
  }
  return out + source.slice(pos);
}
