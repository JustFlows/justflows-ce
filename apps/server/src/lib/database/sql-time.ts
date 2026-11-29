// SPDX-License-Identifier: MIT

/**
 * A UTC timestamp as `YYYY-MM-DD HH:MM:SS`, the form every driver stores in a
 * DATETIME/TIMESTAMP column. Milliseconds are dropped.
 */
export function sqlTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, "");
}
