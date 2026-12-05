import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  BookOpen,
  Download,
  FileUp,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import { SavedWord, WordDefinition } from "../shared/types";
import {
  deleteVocabWord,
  getLocalVocab,
  lookupWord,
  normalizeWord,
  saveVocabWord,
  syncWithBackend
} from "../shared/vocabService";
import { downloadVocabFile } from "../shared/exportUtils";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface HoverState {
  word: SavedWord;
  x: number;
  y: number;
}

interface LookupState {
  word: string;
  x: number;
  y: number;
  loading: boolean;
  error: string | null;
  definition: WordDefinition | null;
  selectedIndex: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function applyHighlightsToTextLayer(
  container: HTMLElement,
  vocabMap: Map<string, SavedWord>
): void {
  const spans = container.querySelectorAll("span");
  const words = Array.from(vocabMap.keys());

  // First unwrap any previous highlights
  container.querySelectorAll("mark.pdf-vocab-highlight").forEach((mark) => {
    const parent = mark.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
      parent.normalize();
    }
  });

  if (words.length === 0) return;

  const pattern = new RegExp(
    `\\b(${words.map(escapeRegExp).join("|")})\\b`,
    "gi"
  );

  spans.forEach((span) => {
    const text = span.textContent ?? "";
    if (!text || !pattern.test(text)) return;
    pattern.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const mark = document.createElement("mark");
      mark.className = "pdf-vocab-highlight";
      mark.dataset.word = match[0].toLowerCase();
      mark.textContent = match[0];
      frag.appendChild(mark);
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex)));
    }

    span.textContent = "";
    span.appendChild(frag);
  });
}

export const ViewerApp: React.FC = () => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [docTitle, setDocTitle] = useState<string>("No PDF loaded");
  const [docUrl, setDocUrl] = useState<string>("");
  const [scale, setScale] = useState<number>(1.35);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [vocab, setVocab] = useState<SavedWord[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [hoverState, setHoverState] = useState<HoverState | null>(null);
  const [lookup, setLookup] = useState<LookupState | null>(null);

  const pagesContainerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const vocabMap = useMemo(() => {
    const map = new Map<string, SavedWord>();
    for (const item of vocab) {
      map.set(item.word.toLowerCase(), item);
    }
    return map;
  }, [vocab]);

  useEffect(() => {
    getLocalVocab().then(setVocab);
    syncWithBackend().then(setVocab);

    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>
    ) => {
      if (changes.pdf_vocab_words?.newValue) {
        setVocab(changes.pdf_vocab_words.newValue as SavedWord[]);
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);
    return () => chrome.storage.onChanged.removeListener(onStorageChange);
  }, []);

  const loadPdfFromUrl = useCallback(async (url: string) => {
    setLoadError(null);
    try {
      const loadingTask = pdfjsLib.getDocument({ url });
      const pdf = await loadingTask.promise;
      setPdfDoc(pdf);
      setDocUrl(url);
      const name = decodeURIComponent(url.split("/").pop()?.split("?")[0] || "Document.pdf");
      setDocTitle(name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (url.startsWith("file://")) {
        setLoadError(
          `Edge blocked direct access to local file URL (${msg}). Either enable "Allow access to file URLs" in edge://extensions -> PDF Vocab -> Details, OR click "Open PDF" above to pick the file directly.`
        );
      } else {
        setLoadError(`Could not load PDF: ${msg}`);
      }
    }
  }, []);

  const loadPdfFromFile = useCallback(async (file: File) => {
    setLoadError(null);
    try {
      const buffer = await file.arrayBuffer();
      const loadingTask = pdfjsLib.getDocument({ data: buffer });
      const pdf = await loadingTask.promise;
      setPdfDoc(pdf);
      setDocTitle(file.name);
      setDocUrl(`local://${file.name}`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to open PDF file.");
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fileParam = params.get("file");
    if (fileParam) {
      void loadPdfFromUrl(fileParam);
    }
  }, [loadPdfFromUrl]);

  // Render all pages when pdfDoc or scale changes
  useEffect(() => {
    const container = pagesContainerRef.current;
    if (!pdfDoc || !container) return;

    let cancelled = false;
    container.innerHTML = "";

    const renderAll = async () => {
      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        if (cancelled) return;
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale });

        const wrapper = document.createElement("div");
        wrapper.className = "pdf-page-wrapper";
        wrapper.style.width = `${viewport.width}px`;
        wrapper.style.height = `${viewport.height}px`;

        const canvas = document.createElement("canvas");
        const outputScale = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(outputScale, 0, 0, outputScale, 0, 0);
          await page.render({ canvasContext: ctx, viewport }).promise;
        }

        const textLayerDiv = document.createElement("div");
        textLayerDiv.className = "textLayer";
        textLayerDiv.style.width = `${viewport.width}px`;
        textLayerDiv.style.height = `${viewport.height}px`;

        wrapper.appendChild(canvas);
        wrapper.appendChild(textLayerDiv);
        container.appendChild(wrapper);

        const textContent = await page.getTextContent();
        const textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerDiv,
          viewport
        });
        await textLayer.render();
        applyHighlightsToTextLayer(textLayerDiv, vocabMap);
      }
    };

    void renderAll();

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, scale]);

  // Re-apply highlights without re-rendering canvases whenever vocabMap updates
  useEffect(() => {
    const container = pagesContainerRef.current;
    if (!container) return;
    container.querySelectorAll<HTMLElement>(".textLayer").forEach((layer) => {
      applyHighlightsToTextLayer(layer, vocabMap);
    });
  }, [vocabMap]);

  const handleMouseOver = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.classList.contains("pdf-vocab-highlight")) {
      const key = target.dataset.word?.toLowerCase() ?? "";
      const saved = vocabMap.get(key);
      if (saved) {
        const rect = target.getBoundingClientRect();
        setHoverState({
          word: saved,
          x: Math.min(rect.left, window.innerWidth - 340),
          y: rect.bottom + 8
        });
      }
    }
  };

  const handleMouseOut = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.classList.contains("pdf-vocab-highlight")) {
      setHoverState(null);
    }
  };

  const triggerLookup = async (rawText: string, x: number, y: number) => {
    const word = normalizeWord(rawText);
    if (!word || word.includes(" ")) return;

    setLookup({
      word,
      x: Math.min(Math.max(12, x), window.innerWidth - 360),
      y: Math.min(Math.max(60, y), window.innerHeight - 380),
      loading: true,
      error: null,
      definition: null,
      selectedIndex: 0
    });

    try {
      const def = await lookupWord(word);
      setLookup((prev) =>
        prev && prev.word === word
          ? { ...prev, loading: false, definition: def }
          : prev
      );
    } catch (err) {
      setLookup((prev) =>
        prev && prev.word === word
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : "Lookup failed"
            }
          : prev
      );
    }
  };

  const handleMouseUp = (e: React.MouseEvent) => {
    // Ignore clicks inside popover
    if ((e.target as HTMLElement).closest(".lookup-popover")) return;

    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (!text || text.split(/\s+/).length > 2) {
      return;
    }

    const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
    const rect = range?.getBoundingClientRect();
    void triggerLookup(
      text,
      rect ? rect.left : e.clientX,
      rect ? rect.bottom + 8 : e.clientY + 10
    );
  };

  const handleSaveCurrentLookup = async () => {
    if (!lookup?.definition) return;
    const chosen =
      lookup.definition.meanings[lookup.selectedIndex] ??
      lookup.definition.meanings[0];
    if (!chosen) return;

    const updated = await saveVocabWord({
      word: lookup.definition.word,
      meaning: chosen.definition,
      part_of_speech: chosen.partOfSpeech,
      phonetic: lookup.definition.phonetic,
      example: chosen.example,
      source_title: docTitle,
      source_url: docUrl,
      context_sentence: ""
    });
    setVocab(updated);
    setLookup(null);
  };

  const handleDeleteWord = async (word: string) => {
    const updated = await deleteVocabWord(word);
    setVocab(updated);
  };

  const filteredVocab = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return vocab;
    return vocab.filter(
      (w) =>
        w.word.toLowerCase().includes(q) ||
        w.meaning.toLowerCase().includes(q) ||
        w.source_title.toLowerCase().includes(q)
    );
  }, [vocab, searchQuery]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && file.type === "application/pdf") {
      void loadPdfFromFile(file);
    }
  };

  return (
    <div
      className="viewer-shell"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <header className="toolbar">
        <div className="toolbar-group">
          <div className="brand">
            <BookOpen size={18} color="#818cf8" />
            <span>PDF Vocab</span>
            <span className="brand-badge">Reader</span>
          </div>
          <span className="doc-title" title={docTitle}>
            {docTitle}
          </span>
        </div>

        <div className="toolbar-group">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void loadPdfFromFile(file);
            }}
          />
          <button
            className="btn btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <FileUp size={15} />
            Open PDF
          </button>

          <button
            className="btn"
            onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
            title="Zoom out"
          >
            <ZoomOut size={15} />
          </button>
          <span style={{ fontSize: 13, minWidth: 46, textAlign: "center" }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            className="btn"
            onClick={() => setScale((s) => Math.min(2.8, +(s + 0.15).toFixed(2)))}
            title="Zoom in"
          >
            <ZoomIn size={15} />
          </button>

          <button
            className="btn"
            onClick={() => setSidebarOpen((v) => !v)}
            title="Toggle vocabulary sidebar"
          >
            {sidebarOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
            Vocab ({vocab.length})
          </button>
        </div>
      </header>

      <div className="workspace">
        <main
          className="pdf-scroll"
          onMouseOver={handleMouseOver}
          onMouseOut={handleMouseOut}
          onMouseUp={handleMouseUp}
        >
          {loadError && <div className="error-banner">{loadError}</div>}

          {!pdfDoc && !loadError && (
            <div className="empty-state">
              <h2>Open a PDF to start reading</h2>
              <p>
                Select or double-click any word to look up its meaning and save it.
                Saved words are highlighted in the PDF so you can hover over them
                anytime to see their meaning inline.
              </p>
              <button
                className="btn btn-primary"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileUp size={16} />
                Choose PDF File (or drag &amp; drop here)
              </button>
            </div>
          )}

          <div ref={pagesContainerRef} />
        </main>

        {sidebarOpen && (
          <aside className="sidebar">
            <div className="sidebar-header">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Search size={14} color="#94a3b8" />
                <input
                  className="sidebar-search"
                  placeholder="Search saved words..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            <div className="sidebar-list">
              {filteredVocab.length === 0 ? (
                <p style={{ color: "#94a3b8", fontSize: 13, padding: 8 }}>
                  No saved words yet. Double-click or select any word in the PDF to look it up and save it.
                </p>
              ) : (
                filteredVocab.map((item) => (
                  <div key={item.word} className="vocab-card">
                    <div className="vocab-card-top">
                      <span className="vocab-card-word">
                        {item.word}{" "}
                        {item.part_of_speech && (
                          <span style={{ fontSize: 11, color: "#94a3b8", fontWeight: 400 }}>
                            ({item.part_of_speech})
                          </span>
                        )}
                      </span>
                      <button
                        className="btn btn-sm"
                        onClick={() => void handleDeleteWord(item.word)}
                        title="Remove word"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <div className="vocab-card-meaning">{item.meaning}</div>
                  </div>
                ))
              )}
            </div>

            <div className="sidebar-footer">
              <button
                className="btn btn-sm"
                onClick={() => downloadVocabFile(vocab, "md")}
              >
                <Download size={13} /> .md
              </button>
              <button
                className="btn btn-sm"
                onClick={() => downloadVocabFile(vocab, "csv")}
              >
                <Download size={13} /> .csv
              </button>
              <button
                className="btn btn-sm"
                onClick={() => downloadVocabFile(vocab, "json")}
              >
                <Download size={13} /> .json
              </button>
            </div>
          </aside>
        )}
      </div>

      {hoverState && (
        <div
          className="vocab-hover-tooltip"
          style={{ left: hoverState.x, top: hoverState.y }}
        >
          <div className="vocab-hover-header">
            <span className="vocab-hover-word">{hoverState.word.word}</span>
            {hoverState.word.phonetic && (
              <span className="vocab-hover-phonetic">{hoverState.word.phonetic}</span>
            )}
            {hoverState.word.part_of_speech && (
              <span className="vocab-hover-pos">{hoverState.word.part_of_speech}</span>
            )}
          </div>
          <div className="vocab-hover-meaning">{hoverState.word.meaning}</div>
          {hoverState.word.example && (
            <div className="vocab-hover-example">“{hoverState.word.example}”</div>
          )}
        </div>
      )}

      {lookup && (
        <div
          className="lookup-popover"
          style={{ left: lookup.x, top: lookup.y }}
        >
          <div className="lookup-header">
            <div>
              <span className="lookup-word">{lookup.word}</span>
              {lookup.definition?.phonetic && (
                <span className="lookup-phonetic">{lookup.definition.phonetic}</span>
              )}
            </div>
            <button
              className="btn btn-sm"
              onClick={() => setLookup(null)}
              aria-label="Close"
            >
              <X size={13} />
            </button>
          </div>

          {lookup.loading && <p style={{ color: "#94a3b8" }}>Looking up meaning...</p>}
          {lookup.error && <p style={{ color: "#fca5a5" }}>{lookup.error}</p>}

          {lookup.definition && (
            <>
              {lookup.definition.meanings.map((m, idx) => (
                <div
                  key={`${m.partOfSpeech}-${idx}`}
                  className={`meaning-option ${lookup.selectedIndex === idx ? "selected" : ""}`}
                  onClick={() => setLookup({ ...lookup, selectedIndex: idx })}
                >
                  {m.partOfSpeech && <div className="meaning-pos">{m.partOfSpeech}</div>}
                  <div>{m.definition}</div>
                  {m.example && (
                    <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 4 }}>
                      “{m.example}”
                    </div>
                  )}
                </div>
              ))}

              <button
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center" }}
                onClick={() => void handleSaveCurrentLookup()}
              >
                Save Word to Vocab
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
