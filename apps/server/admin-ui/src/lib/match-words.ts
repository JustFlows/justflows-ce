// SPDX-License-Identifier: MIT

/** Lower-case words of `text`, in any script. */
function words(text: string): string[] {
  return text.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Whether every word of the query starts a word in `texts`, so "sec head"
 * finds "Security › Headers" and "img gal" finds "Image gallery". An empty
 * query matches everything. Shared by admin search and the block inserter.
 */
export function matchesWords(query: string, texts: readonly string[]): boolean {
  const wanted = words(query);
  if (wanted.length === 0) return true;
  const have = words(texts.join(" "));
  return wanted.every((word) => have.some((candidate) => candidate.startsWith(word)));
}
