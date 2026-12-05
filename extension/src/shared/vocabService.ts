import {
  DEFAULT_SETTINGS,
  ExtensionSettings,
  MeaningEntry,
  SavedWord,
  WordDefinition
} from "./types";

const STORAGE_KEYS = {
  VOCAB: "pdf_vocab_words",
  SETTINGS: "pdf_vocab_settings"
} as const;

export function normalizeWord(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, "");
}

export async function getSettings(): Promise<ExtensionSettings> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...(res[STORAGE_KEYS.SETTINGS] as Partial<ExtensionSettings> | undefined)
  };
}

export async function saveSettings(
  next: Partial<ExtensionSettings>
): Promise<ExtensionSettings> {
  const current = await getSettings();
  const merged = { ...current, ...next };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: merged });
  return merged;
}

export async function getLocalVocab(): Promise<SavedWord[]> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.VOCAB);
  const items = res[STORAGE_KEYS.VOCAB] as SavedWord[] | undefined;
  return Array.isArray(items) ? items : [];
}

async function setLocalVocab(words: SavedWord[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.VOCAB]: words });
}

export async function checkBackendHealth(backendUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const resp = await fetch(`${backendUrl.replace(/\/+$/, "")}/health`, {
      signal: controller.signal
    });
    clearTimeout(timer);
    return resp.ok;
  } catch {
    return false;
  }
}

export async function syncWithBackend(): Promise<SavedWord[]> {
  const settings = await getSettings();
  const local = await getLocalVocab();
  const base = settings.backendUrl.replace(/\/+$/, "");

  try {
    const resp = await fetch(`${base}/api/vocab`);
    if (!resp.ok) return local;
    const remote = (await resp.json()) as SavedWord[];

    // Merge remote and local by word (keep newest updated_at)
    const map = new Map<string, SavedWord>();
    for (const item of remote) {
      map.set(item.word.toLowerCase(), item);
    }
    for (const item of local) {
      const key = item.word.toLowerCase();
      const existing = map.get(key);
      if (!existing || item.updated_at > existing.updated_at) {
        map.set(key, item);
        // Push newer local item to backend
        void fetch(`${base}/api/vocab`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(item)
        }).catch(() => undefined);
      }
    }

    const merged = Array.from(map.values()).sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );
    await setLocalVocab(merged);
    return merged;
  } catch {
    return local;
  }
}

export async function lookupWord(rawWord: string): Promise<WordDefinition> {
  const word = normalizeWord(rawWord);
  if (!word) {
    throw new Error("Please select a valid word.");
  }

  const settings = await getSettings();
  const base = settings.backendUrl.replace(/\/+$/, "");

  // 1. Try FastAPI backend first
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(`${base}/api/define/${encodeURIComponent(word)}`, {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (resp.ok) {
      return (await resp.json()) as WordDefinition;
    }
    if (resp.status === 404) {
      throw new Error(`No definition found for "${word}".`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("No definition found")) {
      throw err;
    }
    // Fall back to public Dictionary API when backend is not running
  }

  const fallbackResp = await fetch(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`
  );
  if (!fallbackResp.ok) {
    throw new Error(`No definition found for "${word}".`);
  }

  const raw = (await fallbackResp.json()) as Array<{
    word?: string;
    phonetic?: string;
    phonetics?: Array<{ text?: string }>;
    meanings?: Array<{
      partOfSpeech?: string;
      definitions?: Array<{ definition?: string; example?: string }>;
    }>;
  }>;

  const entry = raw[0] ?? {};
  let phonetic = entry.phonetic ?? "";
  if (!phonetic && entry.phonetics) {
    phonetic = entry.phonetics.find((p) => p.text)?.text ?? "";
  }

  const meanings: MeaningEntry[] = [];
  for (const m of entry.meanings ?? []) {
    const pos = m.partOfSpeech ?? "";
    for (const d of (m.definitions ?? []).slice(0, 2)) {
      if (d.definition) {
        meanings.push({
          partOfSpeech: pos,
          definition: d.definition,
          example: d.example ?? ""
        });
      }
      if (meanings.length >= 5) break;
    }
    if (meanings.length >= 5) break;
  }

  return {
    word: entry.word ?? word,
    phonetic,
    meanings,
    source: "dictionaryapi.dev"
  };
}

export async function saveVocabWord(
  entry: Omit<SavedWord, "created_at" | "updated_at">
): Promise<SavedWord[]> {
  const now = new Date().toISOString();
  const normalized = normalizeWord(entry.word) || entry.word.trim().toLowerCase();
  const local = await getLocalVocab();
  const existing = local.find((w) => w.word.toLowerCase() === normalized);

  const nextItem: SavedWord = {
    ...entry,
    word: normalized,
    created_at: existing?.created_at ?? now,
    updated_at: now
  };

  const updated = [
    nextItem,
    ...local.filter((w) => w.word.toLowerCase() !== normalized)
  ];
  await setLocalVocab(updated);

  // Best-effort sync to FastAPI backend
  const settings = await getSettings();
  const base = settings.backendUrl.replace(/\/+$/, "");
  void fetch(`${base}/api/vocab`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(nextItem)
  }).catch(() => undefined);

  return updated;
}

export async function deleteVocabWord(word: string): Promise<SavedWord[]> {
  const target = word.trim().toLowerCase();
  const local = await getLocalVocab();
  const updated = local.filter((w) => w.word.toLowerCase() !== target);
  await setLocalVocab(updated);

  const settings = await getSettings();
  const base = settings.backendUrl.replace(/\/+$/, "");
  void fetch(`${base}/api/vocab/${encodeURIComponent(target)}`, {
    method: "DELETE"
  }).catch(() => undefined);

  return updated;
}
