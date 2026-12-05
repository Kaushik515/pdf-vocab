import React, { useEffect, useState } from "react";
import { BookOpen, Download, ExternalLink, Search, Trash2 } from "lucide-react";
import {
  DEFAULT_SETTINGS,
  ExtensionSettings,
  SavedWord,
  WordDefinition
} from "../shared/types";
import {
  checkBackendHealth,
  deleteVocabWord,
  getLocalVocab,
  getSettings,
  lookupWord,
  saveSettings,
  saveVocabWord,
  syncWithBackend
} from "../shared/vocabService";
import { downloadVocabFile } from "../shared/exportUtils";

export const PopupApp: React.FC = () => {
  const [vocab, setVocab] = useState<SavedWord[]>([]);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [query, setQuery] = useState<string>("");
  const [lookupResult, setLookupResult] = useState<WordDefinition | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState<boolean>(false);
  const [currentTabUrl, setCurrentTabUrl] = useState<string>("");

  useEffect(() => {
    void (async () => {
      const s = await getSettings();
      setSettings(s);
      const local = await getLocalVocab();
      setVocab(local);
      const online = await checkBackendHealth(s.backendUrl);
      setBackendOnline(online);
      if (online) {
        const synced = await syncWithBackend();
        setVocab(synced);
      }

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url) setCurrentTabUrl(tab.url);
    })();
  }, []);

  const handleOpenReader = () => {
    const isPdf = currentTabUrl.split("?")[0].toLowerCase().endsWith(".pdf");
    const target = isPdf
      ? chrome.runtime.getURL(`viewer.html?file=${encodeURIComponent(currentTabUrl)}`)
      : chrome.runtime.getURL("viewer.html");
    void chrome.tabs.create({ url: target });
  };

  const handleQuickLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLookingUp(true);
    setLookupError(null);
    setLookupResult(null);
    try {
      const def = await lookupWord(query);
      setLookupResult(def);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Lookup failed");
    } finally {
      setLookingUp(false);
    }
  };

  const handleSaveResult = async () => {
    if (!lookupResult) return;
    const first = lookupResult.meanings[0];
    if (!first) return;
    const updated = await saveVocabWord({
      word: lookupResult.word,
      meaning: first.definition,
      part_of_speech: first.partOfSpeech,
      phonetic: lookupResult.phonetic,
      example: first.example,
      source_title: "Quick Lookup",
      source_url: currentTabUrl,
      context_sentence: ""
    });
    setVocab(updated);
    setLookupResult(null);
    setQuery("");
  };

  const handleToggleAutoPdf = async (checked: boolean) => {
    const next = await saveSettings({ autoOpenPdfs: checked });
    setSettings(next);
  };

  return (
    <div className="popup-shell">
      <header className="popup-header">
        <div className="popup-brand">
          <BookOpen size={17} color="#818cf8" />
          <span>PDF Vocab</span>
        </div>
        <span className={`status-pill ${backendOnline ? "online" : ""}`}>
          {backendOnline ? "FastAPI Connected" : "Offline / Local"}
        </span>
      </header>

      <section className="popup-actions">
        <button className="btn btn-primary" onClick={handleOpenReader}>
          <ExternalLink size={14} />
          Open PDF Vocab Reader
        </button>

        <form className="row" onSubmit={(e) => void handleQuickLookup(e)}>
          <input
            className="input"
            placeholder="Look up a word..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn" type="submit" disabled={lookingUp}>
            <Search size={14} />
          </button>
        </form>

        {lookupError && (
          <div style={{ color: "#fca5a5", fontSize: 12 }}>{lookupError}</div>
        )}

        {lookupResult && (
          <div className="lookup-result">
            <div style={{ fontWeight: 700, marginBottom: 4 }}>
              {lookupResult.word} {lookupResult.phonetic}
            </div>
            <div style={{ color: "#cbd5e1", marginBottom: 8 }}>
              {lookupResult.meanings[0]?.definition}
            </div>
            <button
              className="btn btn-primary"
              style={{ width: "100%" }}
              onClick={() => void handleSaveResult()}
            >
              Save Word
            </button>
          </div>
        )}
      </section>

      <main className="vocab-list">
        {vocab.length === 0 ? (
          <div style={{ color: "#94a3b8", fontSize: 12, textAlign: "center", marginTop: 32 }}>
            No saved words yet. Open a PDF in the PDF Vocab Reader and select any word!
          </div>
        ) : (
          vocab.map((w) => (
            <div key={w.word} className="vocab-item">
              <div className="vocab-item-top">
                <span className="vocab-item-word">{w.word}</span>
                <button
                  className="btn"
                  style={{ padding: "3px 6px" }}
                  onClick={() => void deleteVocabWord(w.word).then(setVocab)}
                  title="Delete"
                >
                  <Trash2 size={12} />
                </button>
              </div>
              <div className="vocab-item-meaning">{w.meaning}</div>
            </div>
          ))
        )}
      </main>

      <footer className="popup-footer">
        <label className="toggle-label">
          <input
            type="checkbox"
            checked={settings.autoOpenPdfs}
            onChange={(e) => void handleToggleAutoPdf(e.target.checked)}
          />
          Auto-open PDFs
        </label>

        <div className="row">
          <button
            className="btn"
            onClick={() => downloadVocabFile(vocab, "md")}
            title="Export Markdown"
          >
            <Download size={12} /> .md
          </button>
          <button
            className="btn"
            onClick={() => downloadVocabFile(vocab, "csv")}
            title="Export CSV"
          >
            <Download size={12} /> .csv
          </button>
        </div>
      </footer>
    </div>
  );
};
