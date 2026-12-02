// SPDX-License-Identifier: MIT

/**
 * Run `task` for every item with at most `limit` running at once, and collect
 * each outcome in input order. One failure never stops the rest.
 */
export async function runLimited<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<Array<{ item: Item; ok: true; value: Result } | { item: Item; ok: false; error: unknown }>> {
  const results: Array<{ item: Item; ok: true; value: Result } | { item: Item; ok: false; error: unknown }> = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index]!;
      try {
        results[index] = { item, ok: true, value: await task(item) };
      } catch (error) {
        results[index] = { item, ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
