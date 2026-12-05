/**
 * Opt-in end-to-end test against a running backend:
 *   PDFVOCAB_IT_URL=http://localhost:8000 PDFVOCAB_IT_TOKEN=<API_TOKEN> npx vitest run sync.integration
 * Skipped by default so `npm test` never needs a server.
 */
import { describe, expect, it } from "vitest";
import { deleteWord, listWords, saveWord, VocabDB } from "@/lib/db";
import { syncNow } from "@/lib/sync";

// `process` is provided by Vitest's Node runtime; declared here to avoid pulling @types/node into the extension build.
declare const process: { env: Record<string, string | undefined> };
const url = process.env.PDFVOCAB_IT_URL;
const token = process.env.PDFVOCAB_IT_TOKEN;

/** Letters only: normalizeWord strips digits at word edges. */
const uniqueWord = () => "it" + Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("");

describe.skipIf(!url || !token)("sync against live backend", () => {
  it("two devices converge, including deletes", async () => {
    const settings = { syncEnabled: true, syncUrl: url!, syncToken: token! };
    const deviceA = new VocabDB(`it-a-${Date.now()}`);
    const deviceB = new VocabDB(`it-b-${Date.now()}`);
    const w = uniqueWord();
    const base = {
      part_of_speech: "noun", phonetic: "", example: "", source_title: "it",
      source_url: "", context_sentence: ""
    };

    await saveWord({ ...base, word: w, meaning: "from A" }, deviceA);
    expect((await syncNow(settings, { database: deviceA })).ok).toBe(true);

    const pullB = await syncNow(settings, { database: deviceB });
    expect(pullB.ok).toBe(true);
    expect((await listWords(deviceB)).some((x) => x.word === w && x.meaning === "from A")).toBe(true);

    await deleteWord(w, deviceB);
    expect((await syncNow(settings, { database: deviceB })).ok).toBe(true);
    expect((await syncNow(settings, { database: deviceA })).ok).toBe(true);
    expect((await listWords(deviceA)).some((x) => x.word === w)).toBe(false);

    await deviceA.delete();
    await deviceB.delete();
  });
});
