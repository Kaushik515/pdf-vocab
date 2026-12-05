/**
 * Dictionary lookup with pluggable providers and a local IndexedDB cache.
 *
 * Providers are tried in order; the first that returns at least one meaning
 * wins. Adding a provider (offline word list, paid API, other languages) means
 * appending to `PROVIDERS`, with no changes to callers.
 */
import { db, normalizeWord, type VocabDB } from "./db";
import type { MeaningEntry, WordDefinition } from "./types";

export interface DictionaryProvider {
  name: string;
  /** Resolve to null when the provider has no entry for the word. */
  lookup(word: string, signal: AbortSignal): Promise<WordDefinition | null>;
}

const MAX_MEANINGS = 5;
const PER_POS = 2;
const TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ---------- dictionaryapi.dev ----------

interface DictApiEntry {
  word?: string;
  phonetic?: string;
  phonetics?: Array<{ text?: string }>;
  meanings?: Array<{
    partOfSpeech?: string;
    definitions?: Array<{ definition?: string; example?: string }>;
  }>;
}

export function parseDictionaryApi(raw: unknown, fallbackWord: string): WordDefinition | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const entry = raw[0] as DictApiEntry;
  const phonetic = entry.phonetic || entry.phonetics?.find((p) => p.text)?.text || "";

  const meanings: MeaningEntry[] = [];
  outer: for (const m of entry.meanings ?? []) {
    for (const d of (m.definitions ?? []).slice(0, PER_POS)) {
      if (!d.definition) continue;
      meanings.push({
        partOfSpeech: m.partOfSpeech ?? "",
        definition: d.definition,
        example: d.example ?? ""
      });
      if (meanings.length >= MAX_MEANINGS) break outer;
    }
  }
  if (meanings.length === 0) return null;
  return { word: entry.word ?? fallbackWord, phonetic, meanings, source: "dictionaryapi.dev" };
}

export const dictionaryApiProvider: DictionaryProvider = {
  name: "dictionaryapi.dev",
  async lookup(word, signal) {
    const resp = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
      { signal }
    );
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`dictionaryapi.dev HTTP ${resp.status}`);
    return parseDictionaryApi(await resp.json(), word);
  }
};

// ---------- Wiktionary REST (fallback) ----------

/** Wiktionary returns HTML fragments; strip tags without needing a DOM (works in the service worker). */
export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

interface WiktionaryEntry {
  partOfSpeech?: string;
  definitions?: Array<{ definition?: string; examples?: string[] }>;
}

export function parseWiktionary(raw: unknown, word: string): WordDefinition | null {
  const entries = (raw as { en?: WiktionaryEntry[] } | null)?.en;
  if (!Array.isArray(entries)) return null;

  const meanings: MeaningEntry[] = [];
  outer: for (const e of entries) {
    for (const d of (e.definitions ?? []).slice(0, PER_POS)) {
      const definition = stripHtml(d.definition ?? "");
      if (!definition) continue;
      meanings.push({
        partOfSpeech: (e.partOfSpeech ?? "").toLowerCase(),
        definition,
        example: stripHtml(d.examples?.[0] ?? "")
      });
      if (meanings.length >= MAX_MEANINGS) break outer;
    }
  }
  if (meanings.length === 0) return null;
  return { word, phonetic: "", meanings, source: "wiktionary" };
}

export const wiktionaryProvider: DictionaryProvider = {
  name: "wiktionary",
  async lookup(word, signal) {
    const resp = await fetch(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
      { signal, headers: { Accept: "application/json" } }
    );
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`wiktionary HTTP ${resp.status}`);
    return parseWiktionary(await resp.json(), word);
  }
};

export const PROVIDERS: DictionaryProvider[] = [dictionaryApiProvider, wiktionaryProvider];

// ---------- Public API ----------

export class WordNotFoundError extends Error {
  constructor(word: string) {
    super(`No definition found for "${word}".`);
    this.name = "WordNotFoundError";
  }
}

export async function lookupWord(
  rawWord: string,
  opts: { providers?: DictionaryProvider[]; database?: VocabDB } = {}
): Promise<WordDefinition> {
  const providers = opts.providers ?? PROVIDERS;
  const database = opts.database ?? db;
  const word = normalizeWord(rawWord);
  if (!word) throw new Error("Please select a valid word.");

  const cached = await database.definitions.get(word);
  if (cached && Date.now() - cached.cached_at < CACHE_TTL_MS) return cached.payload;

  const errors: string[] = [];
  for (const provider of providers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const result = await provider.lookup(word, controller.signal);
      if (result) {
        await database.definitions.put({ word, payload: result, cached_at: Date.now() });
        return result;
      }
    } catch (err) {
      // Network/HTTP failure: log and fall through to the next provider.
      errors.push(`${provider.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  if (errors.length === providers.length) {
    console.warn("[pdf-vocab] all dictionary providers failed", errors);
    throw new Error("Dictionary services are unreachable. Check your connection and try again.");
  }
  throw new WordNotFoundError(word);
}
