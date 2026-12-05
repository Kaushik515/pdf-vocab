import { liveQuery } from "dexie";
import { useEffect, useState } from "react";
import { listWords } from "./db";
import type { SavedWord } from "./types";

/**
 * Live list of saved words. Dexie's liveQuery re-runs whenever the `words`
 * table changes, including writes from other extension contexts (background
 * worker, other tabs), so popup and reader stay in sync without manual refresh.
 */
export function useVocab(): SavedWord[] {
  const [words, setWords] = useState<SavedWord[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => listWords()).subscribe({
      next: setWords,
      error: (err) => console.error("[pdf-vocab] vocab query failed", err)
    });
    return () => sub.unsubscribe();
  }, []);
  return words;
}
