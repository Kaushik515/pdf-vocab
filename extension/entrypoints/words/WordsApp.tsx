import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Check, Copy, Database, Save, Search, Trash2 } from "lucide-react";
import { deleteWord, formatBytes, getStorageInfo, type StorageInfo } from "@/lib/db";
import {
  COPY_FORMATS,
  EXPORT_FORMATS,
  copyVocab,
  defaultFileName,
  saveVocabFile,
  type CopyFormat,
  type ExportFormat
} from "@/lib/export";
import { useVocab } from "@/lib/useVocab";

const ALL = "__all__";
const PREF_COPY = "pdfvocab.copyFormat";
const PREF_SAVE = "pdfvocab.saveFormat";

/** "My Words": the one place to review, filter, copy and save everything you've collected. */
export const WordsApp: React.FC = () => {
  const vocab = useVocab();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<string>(
    () => new URLSearchParams(window.location.search).get("source") ?? ALL
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [copyFormat, setCopyFormat] = useState<CopyFormat>(
    () => (localStorage.getItem(PREF_COPY) as CopyFormat | null) ?? "txt"
  );
  const [saveFormat, setSaveFormat] = useState<ExportFormat>(
    () => (localStorage.getItem(PREF_SAVE) as ExportFormat | null) ?? "txt"
  );
  const [toast, setToast] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageInfo | null>(null);

  useEffect(() => {
    void getStorageInfo().then(setStorage);
  }, [vocab]);

  useEffect(() => localStorage.setItem(PREF_COPY, copyFormat), [copyFormat]);
  useEffect(() => localStorage.setItem(PREF_SAVE, saveFormat), [saveFormat]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  // Drop selections for words that were deleted elsewhere.
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(vocab.map((w) => w.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [vocab]);

  const sources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of vocab) {
      const key = w.source_title || "Unknown source";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [vocab]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return vocab.filter((w) => {
      if (source !== ALL && (w.source_title || "Unknown source") !== source) return false;
      if (!q) return true;
      return w.word.includes(q) || w.meaning.toLowerCase().includes(q);
    });
  }, [vocab, query, source]);

  // Act on the selection if there is one, otherwise on everything currently shown.
  const selectedVisible = visible.filter((w) => selected.has(w.id));
  const target = selectedVisible.length > 0 ? selectedVisible : visible;
  const targetLabel =
    selectedVisible.length > 0
      ? `${selectedVisible.length} selected`
      : `all ${visible.length} shown`;

  const allVisibleSelected = visible.length > 0 && selectedVisible.length === visible.length;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visible.forEach((w) => next.delete(w.id));
      else visible.forEach((w) => next.add(w.id));
      return next;
    });

  const handleCopy = async () => {
    if (target.length === 0) return;
    try {
      await copyVocab(target, copyFormat);
      setToast(`Copied ${target.length} word${target.length === 1 ? "" : "s"}. Paste anywhere.`);
    } catch {
      setToast("Couldn't access the clipboard. Try Save as… instead.");
    }
  };

  const handleSave = async () => {
    if (target.length === 0) return;
    const name = defaultFileName(saveFormat, source !== ALL ? source : "my-vocabulary");
    const result = await saveVocabFile(target, saveFormat, name);
    if (result === "saved") setToast(`Saved ${target.length} words to your file.`);
    else if (result === "downloaded") setToast(`Downloaded ${name}`);
  };

  return (
    <div className="words-shell">
      <header className="words-header">
        <div className="title-block">
          <div className="brand">
            <span className="brand-mark"><BookOpen size={15} /></span>
            <span>PDF Vocab</span>
          </div>
          <h1>My Words <span className="pill count">{vocab.length}</span></h1>
        </div>
        <div className="filters">
          <div className="search-field">
            <Search size={14} />
            <input
              placeholder="Search words or meanings…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search saved words"
            />
          </div>
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Filter by book or page">
            <option value={ALL}>All books &amp; pages</option>
            {sources.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
        </div>
      </header>

      <main className="words-list">
        {vocab.length === 0 ? (
          <div className="empty">
            <span className="empty-icon"><BookOpen size={26} /></span>
            <h2>No saved words yet</h2>
            <p>Open a PDF, select a word you don't know and click <b>Save</b>. It will appear here.</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="empty"><p>No words match your search.</p></div>
        ) : (
          <table>
            <thead>
              <tr>
                <th className="col-check">
                  <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} aria-label="Select all shown" />
                </th>
                <th>Word</th>
                <th>Meaning</th>
                <th className="col-source">Source</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {visible.map((w) => (
                <tr key={w.id} className={selected.has(w.id) ? "is-selected" : ""} onClick={() => toggle(w.id)}>
                  <td className="col-check">
                    <input
                      type="checkbox"
                      checked={selected.has(w.id)}
                      onChange={() => toggle(w.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Select ${w.word}`}
                    />
                  </td>
                  <td>
                    <div className="word-text word">{w.word}</div>
                    <div className="meta">{[w.part_of_speech, w.phonetic].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td>
                    <div>{w.meaning}</div>
                    {w.example && <div className="example">“{w.example}”</div>}
                  </td>
                  <td className="col-source" title={w.source_url}>{w.source_title}</td>
                  <td className="col-actions">
                    <button
                      className="btn btn-ghost btn-icon danger delete-btn"
                      aria-label={`Delete ${w.word}`}
                      title={`Delete ${w.word}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteWord(w.word);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>

      <div className="storage-note">
        <Database size={13} />
        <span>
          Every word you save is kept automatically in this browser. Nothing to download after reading.
          {storage && (
            <> <b>{storage.words}</b> word{storage.words === 1 ? "" : "s"}
              {storage.usageBytes !== null && <> · {formatBytes(storage.usageBytes)} used</>}.</>
          )}{" "}
          Copy or <b>Save as…</b> whenever you like. Tip: keep a backup file, since uninstalling the extension deletes its data.
        </span>
      </div>

      <footer className="action-bar">
        <span className="target-label">Using: <b>{targetLabel}</b></span>
        <div className="action-group">
          <select value={copyFormat} onChange={(e) => setCopyFormat(e.target.value as CopyFormat)} aria-label="Copy format">
            {COPY_FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
          <button className="btn" disabled={target.length === 0} onClick={() => void handleCopy()}>
            <Copy size={14} /> Copy
          </button>
        </div>
        <div className="action-group">
          <select value={saveFormat} onChange={(e) => setSaveFormat(e.target.value as ExportFormat)} aria-label="File format">
            {EXPORT_FORMATS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
          <button className="btn btn-primary" disabled={target.length === 0} onClick={() => void handleSave()}>
            <Save size={14} /> Save as…
          </button>
        </div>
      </footer>

      {toast && (
        <div className="toast" role="status">
          <Check size={14} /> {toast}
        </div>
      )}
    </div>
  );
};
