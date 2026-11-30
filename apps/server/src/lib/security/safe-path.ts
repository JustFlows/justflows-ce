import fs from "node:fs";
import path from "node:path";

/** Resolve a path and ensure it stays inside baseDir (blocks traversal and symlink escapes). */
export function resolvePathUnderBase(baseDir: string, ...segments: string[]): string | null {
  const base = path.resolve(baseDir);
  const candidate = path.resolve(base, ...segments);

  if (candidate !== base && !candidate.startsWith(base + path.sep)) {
    return null;
  }

  /** Resolved the same way as the candidate, so a base that does not exist yet compares like for like. */
  const realBase = realpathOfNearestExisting(base);

  /**
   * A path that does not exist yet is judged by its deepest existing ancestor,
   * resolved, plus the rest. Comparing the unresolved path with the resolved
   * base refused every new path when the base itself ran through a symlink
   * (macOS /var, a symlinked hosting root), and a symlinked parent must still
   * not lead outside the base.
   */
  const realCandidate = realpathOfNearestExisting(candidate);

  if (realCandidate !== realBase && !realCandidate.startsWith(realBase + path.sep)) {
    return null;
  }

  return candidate;
}

/** `realpath` of the deepest existing ancestor, with the missing remainder appended. */
function realpathOfNearestExisting(target: string): string {
  let existing = target;
  const missing: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(existing), ...missing.reverse());
    } catch {
      const parent = path.dirname(existing);
      if (parent === existing) return target;
      missing.push(path.basename(existing));
      existing = parent;
    }
  }
}

/** Only compiled JavaScript entrypoints may be dynamically imported. */
export function isSafePluginEntry(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== ".js" && ext !== ".mjs" && ext !== ".cjs") return false;
  if (filePath.includes(`${path.sep}node_modules${path.sep}`)) return false;
  return true;
}
