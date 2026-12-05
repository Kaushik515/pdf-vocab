import { defineContentScript } from "wxt/utils/define-content-script";
import { normalizeWord } from "@/lib/text";
import { send, VOCAB_CHANGED } from "@/lib/messages";
import { getSettings } from "@/lib/settings";
import type { SavedWord } from "@/lib/types";

export default defineContentScript({
  matches: ["http://*/*", "https://*/*"],
  runAt: "document_idle",
  main() {
    // Same "reading room" palette as lib/theme.css, applied inline because these
    // elements live inside other websites' pages. Follows the OS light/dark setting.
    const palette = () => {
      const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
      return dark
        ? { surface: "#211e1a", text: "#eee7dc", muted: "#a89f92", border: "#36312b", word: "#f0c46a",
            accent: "#6cc2b6", onAccent: "#10201e", btn: "#2a2622", shadow: "0 18px 44px rgba(0,0,0,0.55)" }
        : { surface: "#ffffff", text: "#2a2621", muted: "#6b6358", border: "#e4dccf", word: "#7a4e0b",
            accent: "#1f6b66", onAccent: "#ffffff", btn: "#f3eee6", shadow: "0 16px 40px rgba(60,45,25,0.18)" };
    };
    const UI_FONT = "'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, Roboto, sans-serif";
    const READING_FONT = "'Iowan Old Style', Charter, Georgia, Cambria, serif";

    let vocabMap = new Map<string, SavedWord>();
    let tooltipEl: HTMLDivElement | null = null;
    let popoverEl: HTMLDivElement | null = null;

    function ensureTooltip(): HTMLDivElement {
      if (tooltipEl) return tooltipEl;
      tooltipEl = document.createElement("div");
      tooltipEl.id = "pdf-vocab-web-tooltip";
      Object.assign(tooltipEl.style, {
        position: "fixed",
        zIndex: "2147483647",
        maxWidth: "320px",
        background: palette().surface,
        color: palette().text,
        border: `1px solid ${palette().border}`,
        borderLeft: "3px solid #d49a1f",
        borderRadius: "10px",
        padding: "10px 13px",
        boxShadow: palette().shadow,
        fontFamily: UI_FONT,
        fontSize: "13px",
        lineHeight: "1.45",
        pointerEvents: "none",
        display: "none"
      });
      document.body.appendChild(tooltipEl);
      return tooltipEl;
    }

    function hidePopover(): void {
      if (popoverEl) {
        popoverEl.remove();
        popoverEl = null;
      }
    }

    function escapeRegExp(str: string): string {
      return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function highlightSavedWordsOnPage(): void {
      if (vocabMap.size === 0) return;
      const words = Array.from(vocabMap.keys());
      const pattern = new RegExp(`\\b(${words.map(escapeRegExp).join("|")})\\b`, "gi");

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const tag = parent.tagName;
          if (
            tag === "SCRIPT" ||
            tag === "STYLE" ||
            tag === "TEXTAREA" ||
            tag === "INPUT" ||
            tag === "MARK" ||
            parent.closest("#pdf-vocab-web-popover") ||
            parent.closest("#pdf-vocab-web-tooltip")
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          if (!node.nodeValue || !pattern.test(node.nodeValue)) {
            return NodeFilter.FILTER_REJECT;
          }
          pattern.lastIndex = 0;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      const nodes: Text[] = [];
      let current: Node | null;
      while ((current = walker.nextNode())) {
        nodes.push(current as Text);
      }

      for (const textNode of nodes) {
        const text = textNode.nodeValue ?? "";
        pattern.lastIndex = 0;
        const frag = document.createDocumentFragment();
        let lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = pattern.exec(text)) !== null) {
          if (match.index > lastIndex) {
            frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
          }
          const mark = document.createElement("mark");
          mark.className = "pdf-vocab-web-mark";
          mark.dataset.vocabWord = match[0].toLowerCase();
          mark.textContent = match[0];
          Object.assign(mark.style, {
            background: "rgba(242, 184, 61, 0.3)",
            borderBottom: "2px solid #d49a1f",
            borderRadius: "2px",
            color: "inherit",
            cursor: "help"
          });
          frag.appendChild(mark);
          lastIndex = match.index + match[0].length;
        }

        if (lastIndex < text.length) {
          frag.appendChild(document.createTextNode(text.slice(lastIndex)));
        }
        textNode.parentNode?.replaceChild(frag, textNode);
      }
    }

    function setVocab(list: SavedWord[]): void {
      vocabMap = new Map(list.map((w) => [w.word.toLowerCase(), w]));
    }

    async function refreshVocab(): Promise<void> {
      const settings = await getSettings();
      if (!settings.highlightOnWebPages) return;
      try {
        setVocab(await send({ type: "GET_VOCAB" }));
        highlightSavedWordsOnPage();
      } catch (err) {
        // Extension reloaded/updated while the page stayed open: nothing to do.
        console.debug("[pdf-vocab] could not load vocabulary", err);
      }
    }

    chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
      if (msg?.type === VOCAB_CHANGED) void refreshVocab();
    });

    document.addEventListener("mouseover", (e) => {
      const target = e.target as HTMLElement | null;
      if (!target?.classList.contains("pdf-vocab-web-mark")) return;
      const key = target.dataset.vocabWord ?? "";
      const entry = vocabMap.get(key);
      if (!entry) return;

      const tip = ensureTooltip();
      const rect = target.getBoundingClientRect();
      tip.innerHTML = "";

      const header = document.createElement("div");
      header.style.fontWeight = "700";
      header.style.fontFamily = READING_FONT;
      header.style.fontSize = "15px";
      header.style.color = palette().word;
      header.style.marginBottom = "3px";
      header.textContent = `${entry.word}${entry.part_of_speech ? ` (${entry.part_of_speech})` : ""}`;

      const body = document.createElement("div");
      body.textContent = entry.meaning;

      tip.appendChild(header);
      tip.appendChild(body);
      tip.style.left = `${Math.min(rect.left, window.innerWidth - 320)}px`;
      tip.style.top = `${rect.bottom + 8}px`;
      tip.style.display = "block";
    });

    document.addEventListener("mouseout", (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.classList.contains("pdf-vocab-web-mark") && tooltipEl) {
        tooltipEl.style.display = "none";
      }
    });

    document.addEventListener("dblclick", (e) => {
      const sel = window.getSelection()?.toString().trim() ?? "";
      const word = normalizeWord(sel);
      if (!word || word.includes(" ")) return;

      hidePopover();
      popoverEl = document.createElement("div");
      popoverEl.id = "pdf-vocab-web-popover";
      Object.assign(popoverEl.style, {
        position: "fixed",
        zIndex: "2147483647",
        left: `${Math.min(e.clientX, window.innerWidth - 320)}px`,
        top: `${Math.min(e.clientY + 14, window.innerHeight - 240)}px`,
        width: "310px",
        background: palette().surface,
        color: palette().text,
        border: `1px solid ${palette().border}`,
        borderRadius: "14px",
        padding: "14px",
        boxShadow: palette().shadow,
        fontFamily: UI_FONT,
        fontSize: "13px",
        lineHeight: "1.5"
      });
      popoverEl.textContent = `Looking up "${word}"...`;
      document.body.appendChild(popoverEl);

      send({ type: "LOOKUP_WORD", word }).then((def) => {
        if (!popoverEl) return;
        const first = def.meanings[0];
        popoverEl.innerHTML = "";

        const title = document.createElement("div");
        title.style.fontWeight = "700";
        title.style.fontSize = "19px";
        title.style.fontFamily = READING_FONT;
        title.style.marginBottom = "6px";
        title.textContent = `${def.word} ${def.phonetic}`.trim();

        const meaning = document.createElement("div");
        meaning.style.marginBottom = "10px";
        meaning.style.color = palette().text;
        meaning.textContent = first ? first.definition : "No definition available.";

        const actions = document.createElement("div");
        actions.style.display = "flex";
        actions.style.gap = "8px";

        const saveBtn = document.createElement("button");
        saveBtn.textContent = vocabMap.has(def.word.toLowerCase()) ? "Update saved meaning" : "Save word";
        Object.assign(saveBtn.style, {
          flex: "1",
          padding: "8px 12px",
          borderRadius: "6px",
          border: "none",
          background: palette().accent,
          color: palette().onAccent,
          font: `600 13px ${UI_FONT}`,
          cursor: "pointer"
        });
        saveBtn.onclick = () => {
          if (!first) return;
          send({
              type: "SAVE_WORD",
              payload: {
                word: def.word,
                meaning: first.definition,
                part_of_speech: first.partOfSpeech,
                phonetic: def.phonetic,
                example: first.example,
                source_title: document.title,
                source_url: window.location.href,
                context_sentence: ""
              }
            })
            .then((list) => {
              setVocab(list);
              highlightSavedWordsOnPage();
            })
            .catch((err) => console.warn("[pdf-vocab] save failed", err))
            .finally(hidePopover);
        };

        const closeBtn = document.createElement("button");
        closeBtn.textContent = "Close";
        Object.assign(closeBtn.style, {
          padding: "6px 10px",
          borderRadius: "6px",
          border: `1px solid ${palette().border}`,
          background: palette().btn,
          color: palette().text,
          font: `500 13px ${UI_FONT}`,
          cursor: "pointer"
        });
        closeBtn.onclick = hidePopover;

        actions.appendChild(saveBtn);
        actions.appendChild(closeBtn);
        popoverEl.appendChild(title);
        popoverEl.appendChild(meaning);
        popoverEl.appendChild(actions);
      }).catch((err) => {
        if (popoverEl) popoverEl.textContent = err instanceof Error ? err.message : "Definition not found.";
      });
    });

    document.addEventListener("mousedown", (e) => {
      if (popoverEl && !popoverEl.contains(e.target as Node)) {
        hidePopover();
      }
    });

    void refreshVocab();
  }
});
