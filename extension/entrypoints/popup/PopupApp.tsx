import React, { useEffect, useState } from "react";
import { BookOpen, Check, Cloud, Copy, FileText, List, Plus, RefreshCw, Search, Settings, Trash2 } from "lucide-react";
import { deleteWord, saveWord } from "@/lib/db";
import { lookupWord } from "@/lib/dictionary";
import { copyVocab } from "@/lib/export";
import { getSettings, saveSettings } from "@/lib/settings";
import { getLastSyncResult, resetSyncState, syncNow, type SyncResult } from "@/lib/sync";
import { DEFAULT_SETTINGS, type ExtensionSettings, type WordDefinition } from "@/lib/types";
import { useVocab } from "@/lib/useVocab";

export const PopupApp: React.FC = () => {
  const vocab = useVocab();
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [query, setQuery] = useState("");
  const [lookupResult, setLookupResult] = useState<WordDefinition | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [currentTabUrl, setCurrentTabUrl] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<SyncResult | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void (async () => {
      const s = await getSettings();
      setSettings(s);
      setLastSync(await getLastSyncResult());
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url) setCurrentTabUrl(tab.url);
      if (s.syncEnabled) void runSync(s);
    })();
  }, []);

  const updateSettings = async (next: Partial<ExtensionSettings>) => {
    setSettings(await saveSettings(next));
  };

  const runSync = async (s: ExtensionSettings = settings) => {
    setSyncing(true);
    try {
      setLastSync(await syncNow(s));
    } finally {
      setSyncing(false);
    }
  };

  const handleOpenReader = () => {
    const isPdf = (currentTabUrl.split(/[?#]/)[0] ?? "").toLowerCase().endsWith(".pdf");
    const target = chrome.runtime.getURL(
      isPdf ? `/viewer.html?file=${encodeURIComponent(currentTabUrl)}` : "/viewer.html"
    );
    void chrome.tabs.create({ url: target });
  };

  const openMyWords = () => void chrome.tabs.create({ url: chrome.runtime.getURL("/words.html") });

  const handleCopyAll = async () => {
    if (vocab.length === 0) return;
    try {
      await copyVocab(vocab, "txt");
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      openMyWords(); // clipboard blocked: fall back to the full page
    }
  };

  const handleQuickLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLookingUp(true);
    setLookupError(null);
    setLookupResult(null);
    try {
      setLookupResult(await lookupWord(query));
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Lookup failed");
    } finally {
      setLookingUp(false);
    }
  };

  const handleSaveResult = async () => {
    const first = lookupResult?.meanings[0];
    if (!lookupResult || !first) return;
    await saveWord({
      word: lookupResult.word,
      meaning: first.definition,
      part_of_speech: first.partOfSpeech,
      phonetic: lookupResult.phonetic,
      example: first.example,
      source_title: "Quick Lookup",
      source_url: currentTabUrl,
      context_sentence: ""
    });
    setLookupResult(null);
    setQuery("");
  };

  const syncLabel = syncing ? "Syncing…" : lastSync?.ok ? "Synced" : "Sync issue";

  return (
    <div className="popup-shell">
      <header className="popup-header">
        <div className="brand">
          <span className="brand-mark"><BookOpen size={15} /></span>
          PDF Vocab
        </div>
        <div className="header-actions">
          {settings.syncEnabled && (
            <span className={`pill ${lastSync?.ok ? "ok" : ""}`} title={lastSync?.error ?? "Cloud sync"}>
              <Cloud size={11} /> {syncLabel}
            </span>
          )}
          <button
            className={`btn btn-ghost btn-icon ${showSettings ? "is-active" : ""}`}
            onClick={() => setShowSettings((v) => !v)}
            aria-label="Settings"
            aria-expanded={showSettings}
            title="Settings"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      {showSettings && (
        <section className="settings-panel">
          <label className="switch">
            Open PDF links in PDF Vocab Reader
            <input
              type="checkbox"
              checked={settings.autoOpenPdfs}
              onChange={(e) => void updateSettings({ autoOpenPdfs: e.target.checked })}
            />
          </label>
          <label className="switch">
            Highlight saved words on web pages
            <input
              type="checkbox"
              checked={settings.highlightOnWebPages}
              onChange={(e) => void updateSettings({ highlightOnWebPages: e.target.checked })}
            />
          </label>

          <details className="sync-details" open={settings.syncEnabled}>
            <summary>Cloud sync <span className="muted">(optional, advanced)</span></summary>
            <div className="sync-body">
              <label className="switch">
                Sync across devices
                <input
                  type="checkbox"
                  checked={settings.syncEnabled}
                  onChange={(e) => void updateSettings({ syncEnabled: e.target.checked })}
                />
              </label>
              <input
                className="input"
                placeholder="Sync server URL"
                value={settings.syncUrl}
                onChange={(e) => setSettings({ ...settings, syncUrl: e.target.value })}
                onBlur={() => void resetSyncState().then(() => updateSettings({ syncUrl: settings.syncUrl }))}
              />
              <input
                className="input"
                type="password"
                placeholder="Sync token"
                value={settings.syncToken}
                onChange={(e) => setSettings({ ...settings, syncToken: e.target.value })}
                onBlur={() => void updateSettings({ syncToken: settings.syncToken })}
              />
              <div className="row between">
                <span className="muted small">
                  {lastSync
                    ? lastSync.ok
                      ? `↑${lastSync.pushed} ↓${lastSync.pulled} · ${new Date(lastSync.at).toLocaleTimeString()}`
                      : lastSync.error
                    : "Not synced yet"}
                </span>
                <button className="btn btn-sm" disabled={!settings.syncEnabled || syncing} onClick={() => void runSync()}>
                  <RefreshCw size={12} /> Sync now
                </button>
              </div>
            </div>
          </details>
        </section>
      )}

      <section className="popup-actions">
        <button className="btn btn-primary btn-block" onClick={handleOpenReader}>
          <FileText size={15} />
          Open PDF Reader
        </button>

        <form onSubmit={(e) => void handleQuickLookup(e)}>
          <div className="search-field">
            <Search size={14} />
            <input
              placeholder="Look up any word…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Look up a word"
            />
            {lookingUp && <span className="spinner" aria-label="Looking up" />}
          </div>
        </form>

        {lookupError && <div className="error-text">{lookupError}</div>}

        {lookupResult && (
          <div className="lookup-card">
            <div className="lookup-card-head">
              <span className="word-text lookup-card-word">{lookupResult.word}</span>
              {lookupResult.phonetic && <span className="muted small">{lookupResult.phonetic}</span>}
              {lookupResult.meanings[0]?.partOfSpeech && (
                <span className="pos-tag">{lookupResult.meanings[0].partOfSpeech}</span>
              )}
            </div>
            <p className="lookup-card-meaning">{lookupResult.meanings[0]?.definition}</p>
            <button className="btn btn-primary btn-block" onClick={() => void handleSaveResult()}>
              <Plus size={14} /> Save word
            </button>
          </div>
        )}
      </section>

      <section className="saved-section">
        <div className="saved-head">
          <div>
            <h2>Saved words <span className="pill count">{vocab.length}</span></h2>
            <p className="muted small">Kept automatically. Copy whenever you're done reading.</p>
          </div>
          <div className="saved-actions">
            <button
              className="btn btn-sm"
              onClick={() => void handleCopyAll()}
              disabled={vocab.length === 0}
              title="Copy all words with meanings. Paste anywhere."
            >
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy all"}
            </button>
            <button className="btn btn-sm" onClick={openMyWords} title="See all words, copy a selection or save to a file">
              <List size={13} /> My Words
            </button>
          </div>
        </div>

        <main className="vocab-list">
          {vocab.length === 0 ? (
            <div className="empty-hint">
              <BookOpen size={22} />
              <p>No saved words yet.</p>
              <p className="muted small">Open a PDF, select a word you don't know and click <b>Save</b>.</p>
            </div>
          ) : (
            vocab.map((w) => (
              <article key={w.id} className="vocab-item">
                <div className="vocab-item-body">
                  <div className="vocab-item-top">
                    <span className="word-text">{w.word}</span>
                    {w.part_of_speech && <span className="pos-tag">{w.part_of_speech}</span>}
                  </div>
                  <div className="vocab-item-meaning">{w.meaning}</div>
                </div>
                <button
                  className="btn btn-ghost btn-icon danger delete-btn"
                  onClick={() => void deleteWord(w.word)}
                  aria-label={`Delete ${w.word}`}
                  title="Delete"
                >
                  <Trash2 size={14} />
                </button>
              </article>
            ))
          )}
        </main>
      </section>
    </div>
  );
};
