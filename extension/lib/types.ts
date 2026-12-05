export interface MeaningEntry {
  partOfSpeech: string;
  definition: string;
  example: string;
}

export interface WordDefinition {
  word: string;
  phonetic: string;
  meanings: MeaningEntry[];
  /** Which dictionary provider answered (e.g. "dictionaryapi.dev", "wiktionary"). */
  source: string;
}

/**
 * A saved vocabulary entry.
 *
 * Sync-ready by design: `id` is a client-generated UUID, `updated_at` drives
 * last-write-wins merges, and deletions are soft (`deleted_at`) so they can be
 * propagated to other devices. Field names are snake_case to match the API.
 */
export interface SavedWord {
  id: string;
  word: string;
  meaning: string;
  part_of_speech: string;
  phonetic: string;
  example: string;
  source_title: string;
  source_url: string;
  context_sentence: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** Fields a caller supplies when saving; ids and timestamps are managed by the repo. */
export type SavedWordInput = Pick<
  SavedWord,
  | "word"
  | "meaning"
  | "part_of_speech"
  | "phonetic"
  | "example"
  | "source_title"
  | "source_url"
  | "context_sentence"
>;

export interface ExtensionSettings {
  autoOpenPdfs: boolean;
  highlightOnWebPages: boolean;
  /** Optional cloud sync. Off by default: the extension is fully local-first. */
  syncEnabled: boolean;
  syncUrl: string;
  syncToken: string;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autoOpenPdfs: true,
  highlightOnWebPages: true,
  syncEnabled: false,
  syncUrl: "http://localhost:8000",
  syncToken: ""
};
