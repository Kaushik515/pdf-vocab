import type { SavedWord } from "./types";

/** File formats for "Save as…". */
export type ExportFormat = "txt" | "md" | "csv" | "json";
/** Clipboard formats for "Copy". `tsv` pastes into Excel/Google Sheets as a table. */
export type CopyFormat = "words" | "txt" | "md" | "tsv";

export const EXPORT_FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "txt", label: "Text (.txt)" },
  { value: "md", label: "Markdown (.md)" },
  { value: "csv", label: "Spreadsheet (.csv)" },
  { value: "json", label: "JSON (.json)" }
];

export const COPY_FORMATS: { value: CopyFormat; label: string }[] = [
  { value: "txt", label: "Word – meaning" },
  { value: "words", label: "Words only" },
  { value: "md", label: "Markdown" },
  { value: "tsv", label: "Table (Excel / Sheets)" }
];

const TABLE_COLUMNS = [
  "word",
  "part_of_speech",
  "phonetic",
  "meaning",
  "example",
  "source_title",
  "updated_at"
] as const;

const MIME: Record<ExportFormat, string> = {
  txt: "text/plain;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  csv: "text/csv;charset=utf-8",
  json: "application/json;charset=utf-8"
};

/** Prefix cells starting with = + - @ so spreadsheet apps don't run them as formulas (CSV injection). */
function defuse(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function csvCell(value: string): string {
  return `"${defuse(value).replace(/"/g, '""')}"`;
}

/** TSV cells can't contain tabs/newlines; collapse them so each word stays on one row. */
function tsvCell(value: string): string {
  return defuse(value).replace(/[\t\r\n]+/g, " ");
}

function toText(words: SavedWord[]): string {
  return words
    .map((w) => `${w.word}${w.part_of_speech ? ` (${w.part_of_speech})` : ""} – ${w.meaning}`)
    .join("\n");
}

function toMarkdown(words: SavedWord[]): string {
  const lines = ["# My Vocabulary", ""];
  for (const w of words) {
    const meta = [w.part_of_speech ? `_${w.part_of_speech}_` : "", w.phonetic].filter(Boolean).join(" ");
    lines.push(`## ${w.word}${meta ? ` (${meta})` : ""}`);
    lines.push(`- **Meaning:** ${w.meaning}`);
    if (w.example) lines.push(`- **Example:** ${w.example}`);
    if (w.context_sentence) lines.push(`- **Seen in:** ${w.context_sentence}`);
    if (w.source_title) lines.push(`- **Source:** ${w.source_title}`);
    lines.push("");
  }
  return lines.join("\n");
}

/** Pure formatter (no side effects) so every format is unit-testable. */
export function formatVocab(words: SavedWord[], format: ExportFormat | CopyFormat): string {
  switch (format) {
    case "words":
      return words.map((w) => w.word).join("\n");
    case "txt":
      return toText(words);
    case "md":
      return toMarkdown(words);
    case "json":
      return JSON.stringify(words.map(({ deleted_at: _d, ...rest }) => rest), null, 2);
    case "csv":
      return [
        TABLE_COLUMNS.join(","),
        ...words.map((w) => TABLE_COLUMNS.map((c) => csvCell(w[c] ?? "")).join(","))
      ].join("\n");
    case "tsv":
      return [
        TABLE_COLUMNS.join("\t"),
        ...words.map((w) => TABLE_COLUMNS.map((c) => tsvCell(w[c] ?? "")).join("\t"))
      ].join("\n");
  }
}

export function defaultFileName(format: ExportFormat, label = "my-vocabulary"): string {
  const date = new Date().toISOString().slice(0, 10);
  const safe = label.replace(/\.pdf$/i, "").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${safe || "my-vocabulary"}-${date}.${format}`;
}

/** Copy to the clipboard. Must be called from a user gesture (click). */
export async function copyVocab(words: SavedWord[], format: CopyFormat): Promise<void> {
  await navigator.clipboard.writeText(formatVocab(words, format));
}

export type SaveResult = "saved" | "downloaded" | "cancelled";

interface SaveFilePickerWindow {
  showSaveFilePicker?: (opts: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{ createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }>;
}

/**
 * "Save as…": lets the user choose folder and file name.
 * Uses the File System Access API (Chrome/Edge/Opera/Brave); elsewhere falls
 * back to a normal download, which still asks for a location if the browser's
 * "Ask where to save each file" setting is on.
 * Call from a full extension tab, not the popup (a native dialog closes the popup).
 */
export async function saveVocabFile(
  words: SavedWord[],
  format: ExportFormat,
  fileName = defaultFileName(format)
): Promise<SaveResult> {
  const blob = new Blob([formatVocab(words, format)], { type: MIME[format] });
  const picker = (window as unknown as SaveFilePickerWindow).showSaveFilePicker;

  if (picker) {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [{ description: `${format.toUpperCase()} file`, accept: { [MIME[format].split(";")[0]!]: [`.${format}`] } }]
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return "saved";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      console.warn("[pdf-vocab] save picker failed, falling back to download", err);
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}
