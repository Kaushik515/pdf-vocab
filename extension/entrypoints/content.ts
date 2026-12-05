import { SavedWord, WordDefinition } from "../shared/types";
import { getSettings, normalizeWord } from "../shared/vocabService";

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
    maxWidth: "300px",
    background: "#1e293b",
    color: "#f8fafc",
    border: "1px solid #475569",
    borderRadius: "10px",
    padding: "10px 12px",
    boxShadow: "0 12px 28px rgba(0,0,0,0.4)",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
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
        background: "rgba(250, 204, 21, 0.3)",
        borderBottom: "2px solid #eab308",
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

async function initContent(): Promise<void> {
  const settings = await getSettings();
  chrome.runtime.sendMessage({ type: "GET_VOCAB" }, (resp) => {
    if (resp?.ok && Array.isArray(resp.data)) {
      vocabMap = new Map(
        (resp.data as SavedWord[]).map((w) => [w.word.toLowerCase(), w])
      );
      if (settings.highlightOnWebPages) {
        highlightSavedWordsOnPage();
      }
    }
  });
}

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
  header.style.color = "#fde047";
  header.style.marginBottom = "4px";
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
    width: "300px",
    background: "#1e293b",
    color: "#f8fafc",
    border: "1px solid #4f46e5",
    borderRadius: "10px",
    padding: "12px",
    boxShadow: "0 16px 36px rgba(0,0,0,0.45)",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    fontSize: "13px"
  });
  popoverEl.textContent = `Looking up "${word}"...`;
  document.body.appendChild(popoverEl);

  chrome.runtime.sendMessage({ type: "LOOKUP_WORD", word }, (resp) => {
    if (!popoverEl) return;
    if (!resp?.ok) {
      popoverEl.textContent = resp?.error || "Definition not found.";
      return;
    }

    const def = resp.data as WordDefinition;
    const first = def.meanings[0];
    popoverEl.innerHTML = "";

    const title = document.createElement("div");
    title.style.fontWeight = "700";
    title.style.fontSize = "15px";
    title.style.marginBottom = "6px";
    title.textContent = `${def.word} ${def.phonetic}`.trim();

    const meaning = document.createElement("div");
    meaning.style.marginBottom = "10px";
    meaning.style.color = "#e2e8f0";
    meaning.textContent = first ? first.definition : "No definition available.";

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.gap = "8px";

    const saveBtn = document.createElement("button");
    saveBtn.textContent = "Save Word";
    Object.assign(saveBtn.style, {
      flex: "1",
      padding: "6px 10px",
      borderRadius: "6px",
      border: "none",
      background: "#4f46e5",
      color: "#fff",
      fontWeight: "600",
      cursor: "pointer"
    });
    saveBtn.onclick = () => {
      if (!first) return;
      chrome.runtime.sendMessage(
        {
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
        },
        (saveResp) => {
          if (saveResp?.ok && Array.isArray(saveResp.data)) {
            vocabMap = new Map(
              (saveResp.data as SavedWord[]).map((w) => [w.word.toLowerCase(), w])
            );
            highlightSavedWordsOnPage();
          }
          hidePopover();
        }
      );
    };

    const closeBtn = document.createElement("button");
    closeBtn.textContent = "Close";
    Object.assign(closeBtn.style, {
      padding: "6px 10px",
      borderRadius: "6px",
      border: "1px solid #475569",
      background: "#0f172a",
      color: "#cbd5e1",
      cursor: "pointer"
    });
    closeBtn.onclick = hidePopover;

    actions.appendChild(saveBtn);
    actions.appendChild(closeBtn);
    popoverEl.appendChild(title);
    popoverEl.appendChild(meaning);
    popoverEl.appendChild(actions);
  });
});

document.addEventListener("mousedown", (e) => {
  if (popoverEl && !popoverEl.contains(e.target as Node)) {
    hidePopover();
  }
});

void initContent();
