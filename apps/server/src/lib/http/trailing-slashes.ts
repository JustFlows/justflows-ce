/**
 * Strip trailing "/" with a linear scan. `/\/+$/` is a polynomial-time match on
 * a long run of slashes (CodeQL `js/polynomial-redos`), so values a request or
 * an installer form supplies go through this instead.
 */
export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return value.slice(0, end);
}
