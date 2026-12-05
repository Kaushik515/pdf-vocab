export interface MeaningEntry {
  partOfSpeech: string;
  definition: string;
  example: string;
}

export interface WordDefinition {
  word: string;
  phonetic: string;
  meanings: MeaningEntry[];
  source: string;
}

export interface SavedWord {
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
}

export interface ExtensionSettings {
  backendUrl: string;
  autoOpenPdfs: boolean;
  highlightOnWebPages: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  backendUrl: "http://localhost:8000",
  autoOpenPdfs: true,
  highlightOnWebPages: true
};
