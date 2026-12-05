/**
 * Typed messaging between content scripts and the background service worker.
 * Content scripts can't open the extension's IndexedDB (different origin), so
 * every data operation they need is proxied through these messages.
 */
import type { SavedWord, SavedWordInput, WordDefinition } from "./types";

export type Request =
  | { type: "LOOKUP_WORD"; word: string }
  | { type: "SAVE_WORD"; payload: SavedWordInput }
  | { type: "GET_VOCAB" };

export interface ResponseMap {
  LOOKUP_WORD: WordDefinition;
  SAVE_WORD: SavedWord[];
  GET_VOCAB: SavedWord[];
}

export type Response<T> = { ok: true; data: T } | { ok: false; error: string };

/** Broadcast from background → all tabs when the vocabulary changes. */
export const VOCAB_CHANGED = "VOCAB_CHANGED" as const;

export async function send<R extends Request>(req: R): Promise<ResponseMap[R["type"]]> {
  const resp = (await chrome.runtime.sendMessage(req)) as Response<ResponseMap[R["type"]]> | undefined;
  if (!resp) throw new Error("No response from extension background.");
  if (!resp.ok) throw new Error(resp.error);
  return resp.data;
}
