/**
 * Local-first storage (IndexedDB via Dexie).
 *
 * All extension pages (popup, viewer, background) share the extension origin,
 * so they share this database. Content scripts run in the web page's origin and
 * must go through background messaging instead (see lib/messages.ts).
 */
import Dexie, { type EntityTable } from "dexie";
import { normalizeWord } from "./text";
import type { SavedWord, SavedWordInput, WordDefinition } from "./types";

export { normalizeWord };

export interface CachedDefinition {
  word: string;
  payload: WordDefinition;
  cached_at: number;
}

export interface MetaRow {
  key: string;
  value: string;
}

export class VocabDB extends Dexie {
  words!: EntityTable<SavedWord, "id">;
  definitions!: EntityTable<CachedDefinition, "word">;
  meta!: EntityTable<MetaRow, "key">;

  constructor(name = "pdf-vocab") {
    super(name);
    // Indexes: &word = unique; updated_at for sync deltas and ordering.
    this.version(1).stores({
      words: "id, &word, updated_at, deleted_at",
      definitions: "word, cached_at",
      meta: "key"
    });
  }
}

export const db = new VocabDB();

function nowIso(): string {
  return new Date().toISOString();
}

/** Active (non-deleted) words, newest first. */
export async function listWords(database: VocabDB = db): Promise<SavedWord[]> {
  const rows = await database.words.orderBy("updated_at").reverse().toArray();
  return rows.filter((w) => !w.deleted_at);
}

/** Insert or update a word. Re-saving a deleted word revives it with the same id. */
export async function saveWord(
  input: SavedWordInput,
  database: VocabDB = db
): Promise<SavedWord> {
  const word = normalizeWord(input.word) || input.word.trim().toLowerCase();
  if (!word) throw new Error("Word must not be empty.");
  if (!input.meaning.trim()) throw new Error("Meaning must not be empty.");

  return database.transaction("rw", database.words, async () => {
    const existing = await database.words.where("word").equals(word).first();
    const now = nowIso();
    const row: SavedWord = {
      ...input,
      word,
      meaning: input.meaning.trim(),
      id: existing?.id ?? crypto.randomUUID(),
      created_at: existing && !existing.deleted_at ? existing.created_at : now,
      updated_at: now,
      deleted_at: null
    };
    await database.words.put(row);
    return row;
  });
}

/** Soft-delete so the deletion can be synced; returns false if not found. */
export async function deleteWord(raw: string, database: VocabDB = db): Promise<boolean> {
  const word = normalizeWord(raw) || raw.trim().toLowerCase();
  const existing = await database.words.where("word").equals(word).first();
  if (!existing || existing.deleted_at) return false;
  const now = nowIso();
  await database.words.update(existing.id, { deleted_at: now, updated_at: now });
  return true;
}

export async function getMeta(key: string, database: VocabDB = db): Promise<string | null> {
  return (await database.meta.get(key))?.value ?? null;
}

export async function setMeta(key: string, value: string, database: VocabDB = db): Promise<void> {
  await database.meta.put({ key, value });
}

/**
 * Keep the dictionary *lookup cache* bounded (saved words are never pruned).
 * Drops entries older than `maxAgeMs`, then the oldest beyond `maxEntries`.
 */
export async function pruneDefinitionCache(
  { maxEntries = 2000, maxAgeMs = 30 * 24 * 60 * 60 * 1000 } = {},
  database: VocabDB = db
): Promise<number> {
  const expired = await database.definitions.where("cached_at").below(Date.now() - maxAgeMs).primaryKeys();
  await database.definitions.bulkDelete(expired);
  const overflow = (await database.definitions.count()) - maxEntries;
  let trimmed = 0;
  if (overflow > 0) {
    const oldest = await database.definitions.orderBy("cached_at").limit(overflow).primaryKeys();
    await database.definitions.bulkDelete(oldest);
    trimmed = oldest.length;
  }
  return expired.length + trimmed;
}

export interface StorageInfo {
  words: number;
  /** Bytes used by this extension's storage, when the browser reports it. */
  usageBytes: number | null;
}

export async function getStorageInfo(database: VocabDB = db): Promise<StorageInfo> {
  const words = await database.words.filter((w) => !w.deleted_at).count();
  let usageBytes: number | null = null;
  try {
    usageBytes = (await navigator.storage?.estimate?.())?.usage ?? null;
  } catch {
    usageBytes = null;
  }
  return { words, usageBytes };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const LEGACY_VOCAB_KEY = "pdf_vocab_words";

/**
 * One-time migration from v1 (array in chrome.storage.local) to IndexedDB.
 * Idempotent: the legacy key is removed only after a successful import.
 */
export async function migrateLegacyStorage(database: VocabDB = db): Promise<number> {
  const res = await chrome.storage.local.get(LEGACY_VOCAB_KEY);
  const legacy = res[LEGACY_VOCAB_KEY] as Array<Partial<SavedWord>> | undefined;
  if (!Array.isArray(legacy) || legacy.length === 0) return 0;

  let imported = 0;
  await database.transaction("rw", database.words, async () => {
    for (const item of legacy) {
      const word = normalizeWord(item.word ?? "");
      if (!word || !item.meaning) continue;
      const exists = await database.words.where("word").equals(word).first();
      if (exists) continue;
      const ts = item.updated_at ?? nowIso();
      await database.words.add({
        id: crypto.randomUUID(),
        word,
        meaning: item.meaning,
        part_of_speech: item.part_of_speech ?? "",
        phonetic: item.phonetic ?? "",
        example: item.example ?? "",
        source_title: item.source_title ?? "",
        source_url: item.source_url ?? "",
        context_sentence: item.context_sentence ?? "",
        created_at: item.created_at ?? ts,
        updated_at: ts,
        deleted_at: null
      });
      imported++;
    }
  });
  await chrome.storage.local.remove(LEGACY_VOCAB_KEY);
  return imported;
}
