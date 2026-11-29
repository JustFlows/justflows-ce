// SPDX-License-Identifier: MIT

/**
 * A JSON column's value: PostgreSQL returns it parsed, MySQL and MariaDB as
 * text. Null, an empty string, or text that is not JSON reads as null.
 */
export function parseJsonColumn<T>(value: unknown): T | null {
  if (value == null) return null;
  if (typeof value === "string") {
    if (!value) return null;
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}
