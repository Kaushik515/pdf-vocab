import { DEFAULT_SETTINGS, type ExtensionSettings } from "./types";

// Settings stay in chrome.storage.local (small, and readable from content scripts).
const SETTINGS_KEY = "pdf_vocab_settings";

export async function getSettings(): Promise<ExtensionSettings> {
  const res = await chrome.storage.local.get(SETTINGS_KEY);
  return {
    ...DEFAULT_SETTINGS,
    ...(res[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined)
  };
}

export async function saveSettings(
  next: Partial<ExtensionSettings>
): Promise<ExtensionSettings> {
  const merged = { ...(await getSettings()), ...next };
  await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  return merged;
}
