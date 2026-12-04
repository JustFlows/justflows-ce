// SPDX-License-Identifier: MIT

/** Suffix of a plugin's own site switch, such as `justflows.example.enabled`. */
export const PLUGIN_ENABLED_SUFFIX = ".enabled";

/**
 * A missing flag is on. A stored value above 0 is on. Writing 0 turns it off.
 * Clearing a stored on value turns it off. Leaving a missing flag missing does not.
 */
export function flagMustStayOn(previous: number | null, next: number | null): boolean {
  if (previous === 0) return false;
  if (next === 0) return true;
  return previous !== null && previous > 0 && next === null;
}

/**
 * Limits to persist while a core or plugin update is in progress. A subsite
 * flag that was on is left on. The installation root is not passed here.
 */
export function limitsKeepingSubsiteFlags(
  stored: ReadonlyMap<string, number>,
  incoming: Record<string, number | null>,
  mode: "replace" | "merge",
): Record<string, number | null> {
  const kept: Record<string, number | null> = {};
  for (const [key, limit] of Object.entries(incoming)) {
    if (key.endsWith(PLUGIN_ENABLED_SUFFIX)) {
      const found = stored.get(key);
      const previous = found === undefined ? null : found;
      if (flagMustStayOn(previous, limit ?? null)) {
        if (previous !== null && previous > 0) kept[key] = previous;
        continue;
      }
    }
    kept[key] = limit ?? null;
  }
  if (mode === "replace") {
    for (const [key, previous] of stored) {
      if (!key.endsWith(PLUGIN_ENABLED_SUFFIX) || previous <= 0 || key in kept) continue;
      kept[key] = previous;
    }
  }
  return kept;
}
