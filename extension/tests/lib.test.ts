import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteWord, formatBytes, listWords, pruneDefinitionCache, saveWord, VocabDB } from "@/lib/db";
import {
  lookupWord,
  parseDictionaryApi,
  parseWiktionary,
  stripHtml,
  WordNotFoundError,
  type DictionaryProvider
} from "@/lib/dictionary";
import { csvCell, defaultFileName, formatVocab } from "@/lib/export";
import { mergeRemote, syncNow } from "@/lib/sync";
import { normalizeWord } from "@/lib/text";
import type { SavedWord, SavedWordInput } from "@/lib/types";

const input = (word: string, meaning = "m"): SavedWordInput => ({
  word,
  meaning,
  part_of_speech: "noun",
  phonetic: "",
  example: "",
  source_title: "t",
  source_url: "",
  context_sentence: ""
});

let db: VocabDB;
let dbCounter = 0;
beforeEach(() => {
  db = new VocabDB(`test-${++dbCounter}`);
});
afterEach(async () => {
  await db.delete();
});

describe("normalizeWord", () => {
  it.each([
    ["  Hello, ", "hello"],
    ['"Serendipity."', "serendipity"],
    ["don't", "don't"],
    ["well-known—", "well-known"],
    ["Café!", "café"],
    ["123", ""]
  ])("%s -> %s", (raw, expected) => expect(normalizeWord(raw)).toBe(expected));
});

describe("db", () => {
  it("saves, updates in place, and lists newest first", async () => {
    const a = await saveWord(input("Alpha"), db);
    await saveWord(input("beta"), db);
    const a2 = await saveWord(input("ALPHA", "updated"), db);
    expect(a2.id).toBe(a.id);
    const list = await listWords(db);
    expect(list.map((w) => w.word)).toEqual(["alpha", "beta"]);
    expect(list[0]?.meaning).toBe("updated");
  });

  it("soft-deletes and revives with the same id", async () => {
    const a = await saveWord(input("gamma"), db);
    expect(await deleteWord("Gamma", db)).toBe(true);
    expect(await listWords(db)).toHaveLength(0);
    expect((await db.words.get(a.id))?.deleted_at).not.toBeNull();
    const revived = await saveWord(input("gamma"), db);
    expect(revived.id).toBe(a.id);
    expect(revived.deleted_at).toBeNull();
  });

  it("rejects empty meaning", async () => {
    await expect(saveWord(input("x", "  "), db)).rejects.toThrow();
  });
});

describe("storage upkeep", () => {
  const def = { word: "w", phonetic: "", meanings: [], source: "t" };

  it("prunes only the lookup cache, never saved words", async () => {
    await saveWord(input("keepme"), db);
    const now = Date.now();
    await db.definitions.bulkPut([
      { word: "old", payload: def, cached_at: now - 40 * 24 * 3600 * 1000 },
      { word: "a", payload: def, cached_at: now - 3000 },
      { word: "b", payload: def, cached_at: now - 2000 },
      { word: "c", payload: def, cached_at: now - 1000 }
    ]);
    const removed = await pruneDefinitionCache({ maxEntries: 2 }, db);
    expect(removed).toBe(2); // "old" expired + "a" over the cap
    expect((await db.definitions.toCollection().primaryKeys()).sort()).toEqual(["b", "c"]);
    expect((await listWords(db)).map((w) => w.word)).toEqual(["keepme"]);
  });

  it("formats byte sizes for the UI", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(5 * 1024)).toBe("5 KB");
    expect(formatBytes(5.25 * 1024 * 1024)).toBe("5.3 MB");
  });

  it("stays small: 10,000 saved words is only a few MB", async () => {
    const sample = await saveWord({ ...input("serendipity", "The occurrence of events by chance in a happy or beneficial way."), example: "a fortunate stroke of serendipity", source_title: "Some Book Title.pdf" }, db);
    const bytes = new Blob([JSON.stringify(sample)]).size;
    expect(bytes * 10_000).toBeLessThan(6 * 1024 * 1024);
  });
});

describe("dictionary", () => {
  it("parses dictionaryapi.dev payloads", () => {
    const def = parseDictionaryApi(
      [
        {
          word: "test",
          phonetics: [{}, { text: "/tɛst/" }],
          meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "a trial" }] }]
        }
      ],
      "test"
    );
    expect(def?.phonetic).toBe("/tɛst/");
    expect(def?.meanings[0]?.definition).toBe("a trial");
  });

  it("parses wiktionary payloads and strips HTML", () => {
    const def = parseWiktionary(
      { en: [{ partOfSpeech: "Noun", definitions: [{ definition: "A <b>trial</b> &amp; error" }] }] },
      "test"
    );
    expect(def?.meanings[0]).toMatchObject({ partOfSpeech: "noun", definition: "A trial & error" });
    expect(stripHtml("<i>a</i>&nbsp;b")).toBe("a b");
  });

  it("falls back to the next provider and caches the result", async () => {
    const failing: DictionaryProvider = { name: "down", lookup: vi.fn().mockRejectedValue(new Error("boom")) };
    const ok: DictionaryProvider = {
      name: "ok",
      lookup: vi.fn().mockResolvedValue({ word: "w", phonetic: "", meanings: [{ partOfSpeech: "", definition: "d", example: "" }], source: "ok" })
    };
    const first = await lookupWord("W", { providers: [failing, ok], database: db });
    expect(first.source).toBe("ok");
    await lookupWord("w", { providers: [failing, ok], database: db });
    expect(ok.lookup).toHaveBeenCalledTimes(1); // second call served from cache
  });

  it("distinguishes not-found from unreachable", async () => {
    const none: DictionaryProvider = { name: "none", lookup: async () => null };
    await expect(lookupWord("zzz", { providers: [none], database: db })).rejects.toBeInstanceOf(WordNotFoundError);
    const down: DictionaryProvider = { name: "down", lookup: async () => { throw new Error("x"); } };
    await expect(lookupWord("zzz2", { providers: [down], database: db })).rejects.toThrow(/unreachable/);
  });
});

describe("export", () => {
  const w = (word: string, meaning: string, extra: Partial<SavedWord> = {}): SavedWord => ({
    ...input(word, meaning), id: word, created_at: "c", updated_at: "u", deleted_at: null, ...extra
  });
  const words = [w("serendipity", "a happy accident"), w("ephemeral", "lasting a short time", { part_of_speech: "adjective" })];

  it("guards CSV cells against formula injection", () => {
    expect(csvCell("=SUM(A1)")).toBe(`"'=SUM(A1)"`);
    expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
  });

  it("copies words only, one per line", () => {
    expect(formatVocab(words, "words")).toBe("serendipity\nephemeral");
  });

  it("formats readable text", () => {
    expect(formatVocab(words, "txt")).toBe(
      "serendipity (noun) – a happy accident\nephemeral (adjective) – lasting a short time"
    );
  });

  it("formats a paste-ready spreadsheet table (TSV) without breaking rows", () => {
    const tsv = formatVocab([w("x", "line one\nline\ttwo")], "tsv").split("\n");
    expect(tsv).toHaveLength(2);
    expect(tsv[1]?.split("\t")[3]).toBe("line one line two");
  });

  it("formats markdown and json", () => {
    expect(formatVocab(words, "md")).toContain("## serendipity (_noun_)");
    expect(JSON.parse(formatVocab(words, "json"))[0]).not.toHaveProperty("deleted_at");
  });

  it("builds safe, dated file names", () => {
    expect(defaultFileName("txt", "My Book: Vol 1.pdf")).toMatch(/^My-Book-Vol-1-\d{4}-\d{2}-\d{2}\.txt$/);
    expect(defaultFileName("csv", "???")).toMatch(/^my-vocabulary-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

describe("sync", () => {
  const remote = (word: string, updated_at: string, id = `r-${word}`): SavedWord => ({
    ...input(word, "remote"),
    id,
    created_at: updated_at,
    updated_at,
    deleted_at: null
  });

  it("merges last-write-wins by word, adopting the remote id", async () => {
    const local = await saveWord(input("delta", "local"), db);
    // Older remote loses
    expect(await mergeRemote([remote("delta", "2000-01-01T00:00:00.000Z")], db)).toBe(0);
    // Newer remote wins and replaces the local row (different id)
    expect(await mergeRemote([remote("delta", "2999-01-01T00:00:00.000Z")], db)).toBe(1);
    expect(await db.words.get(local.id)).toBeUndefined();
    expect((await listWords(db))[0]?.meaning).toBe("remote");
  });

  it("pushes local changes, stores the cursor, and only pushes deltas next time", async () => {
    await saveWord(input("eps"), db);
    const bodies: Array<{ cursor: number | null; changes: SavedWord[] }> = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ cursor: 7, changes: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const settings = { syncEnabled: true, syncUrl: "http://localhost:8000", syncToken: "t" };

    const r1 = await syncNow(settings, { database: db, fetchImpl });
    expect(r1).toMatchObject({ ok: true, pushed: 1 });
    expect(bodies[0]?.cursor).toBeNull();

    const r2 = await syncNow(settings, { database: db, fetchImpl });
    expect(r2.pushed).toBe(0);
    expect(bodies[1]?.cursor).toBe(7);
  });

  it("reports auth errors without throwing", async () => {
    const fetchImpl = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
    const r = await syncNow({ syncEnabled: true, syncUrl: "http://x", syncToken: "bad" }, { database: db, fetchImpl });
    expect(r).toMatchObject({ ok: false, error: "Sync token rejected" });
  });
});
