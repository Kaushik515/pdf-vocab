import { SavedWord } from "./types";

export function downloadVocabFile(
  words: SavedWord[],
  format: "md" | "csv" | "json"
): void {
  let content = "";
  let mime = "text/plain;charset=utf-8";
  const ext = format;

  if (format === "json") {
    content = JSON.stringify(words, null, 2);
    mime = "application/json;charset=utf-8";
  } else if (format === "csv") {
    const escapeCsv = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = [
      ["word", "part_of_speech", "phonetic", "meaning", "example", "source_title", "updated_at"].join(",")
    ];
    for (const w of words) {
      rows.push(
        [
          escapeCsv(w.word),
          escapeCsv(w.part_of_speech),
          escapeCsv(w.phonetic),
          escapeCsv(w.meaning),
          escapeCsv(w.example),
          escapeCsv(w.source_title),
          escapeCsv(w.updated_at)
        ].join(",")
      );
    }
    content = rows.join("\n");
    mime = "text/csv;charset=utf-8";
  } else {
    const lines = ["# PDF Vocabulary List", ""];
    for (const w of words) {
      const meta = [
        w.part_of_speech ? `_${w.part_of_speech}_` : "",
        w.phonetic
      ]
        .filter(Boolean)
        .join(" ");
      lines.push(`## ${w.word}${meta ? ` (${meta})` : ""}`);
      lines.push(`- **Meaning:** ${w.meaning}`);
      if (w.example) lines.push(`- **Example:** ${w.example}`);
      if (w.source_title) lines.push(`- **Source:** ${w.source_title}`);
      lines.push("");
    }
    content = lines.join("\n");
    mime = "text/markdown;charset=utf-8";
  }

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pdf-vocab.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
