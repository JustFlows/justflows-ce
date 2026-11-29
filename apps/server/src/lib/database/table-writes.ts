// SPDX-License-Identifier: MIT

interface TableWriteListener {
  pattern: RegExp;
  fn: () => void;
}

const tableWriteListeners: TableWriteListener[] = [];

/**
 * Call `fn` after any statement that inserts, updates, or deletes rows in one
 * of `tables`, and after every transaction (its statements are not inspected).
 * In-process caches of hot rows use this so no writer has to remember to
 * invalidate them. A listener must be cheap; one that throws is skipped.
 */
export function onTableWrite(tables: readonly string[], fn: () => void): void {
  const names = tables.map((table) => table.replace(/[^a-z0-9_]/gi, "")).join("|");
  const pattern = new RegExp(`^\\s*(?:INSERT\\s+(?:IGNORE\\s+)?INTO|REPLACE\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+[\`"]?(?:${names})[\`"]?(?![\\w])`, "i");
  tableWriteListeners.push({ pattern, fn });
}

export function notifyTableWrite([sql]: readonly unknown[]): void {
  if (typeof sql !== "string") return;
  for (const listener of tableWriteListeners) {
    if (listener.pattern.test(sql)) run(listener);
  }
}

export function notifyTransaction(): void {
  for (const listener of tableWriteListeners) run(listener);
}

function run(listener: TableWriteListener): void {
  try {
    listener.fn();
  } catch {
    /** A cache that failed to clear expires on its own TTL. */
  }
}
