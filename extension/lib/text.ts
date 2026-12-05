/**
 * Dependency-free text helpers. Safe to import from content scripts
 * (do NOT import lib/db there: it would open IndexedDB in the web page's origin).
 */

/**
 * Lowercase a selection and trim punctuation from both ends, keeping inner
 * apostrophes and hyphens ("don't", "well-known"). Unicode-aware.
 */
export function normalizeWord(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[^\p{L}]+|[^\p{L}'-]+$/gu, "")
    .replace(/['-]+$/, "");
}

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
