/**
 * Quotes a string as a single POSIX shell word. Single quotes disable every
 * expansion ($, `, \, !), so the only character needing care is the single
 * quote itself, which is closed, escaped, and reopened.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
