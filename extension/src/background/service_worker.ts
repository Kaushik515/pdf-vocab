import {
  getLocalVocab,
  getSettings,
  lookupWord,
  saveVocabWord
} from "../shared/vocabService";

const CONTEXT_MENU_ID = "pdf-vocab-lookup";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: 'Look up & Save "%s" in PDF Vocab',
    contexts: ["selection"]
  });
});

function isPdfUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith("chrome-extension://") || url.startsWith("extension://")) {
    return false;
  }
  const clean = url.split("#")[0].split("?")[0].toLowerCase();
  return clean.endsWith(".pdf");
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const url = changeInfo.url || tab.url;
  if (!url || !isPdfUrl(url)) return;
  if (changeInfo.status !== "loading" && !changeInfo.url) return;

  const settings = await getSettings();
  if (!settings.autoOpenPdfs) return;

  const viewerUrl = chrome.runtime.getURL(
    `viewer.html?file=${encodeURIComponent(url)}`
  );
  chrome.tabs.update(tabId, { url: viewerUrl }).catch(() => undefined);
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !info.selectionText) return;
  const word = info.selectionText.trim();
  if (!word) return;

  try {
    const def = await lookupWord(word);
    const first = def.meanings[0];
    if (first) {
      await saveVocabWord({
        word: def.word,
        meaning: first.definition,
        part_of_speech: first.partOfSpeech,
        phonetic: def.phonetic,
        example: first.example,
        source_title: tab?.title ?? "Browser",
        source_url: tab?.url ?? "",
        context_sentence: ""
      });
    }
  } catch {
    // Ignore failed background lookup
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "LOOKUP_WORD") {
    lookupWord(String(message.word ?? ""))
      .then((def) => sendResponse({ ok: true, data: def }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Lookup failed"
        })
      );
    return true;
  }

  if (message?.type === "SAVE_WORD") {
    saveVocabWord(message.payload)
      .then((list) => sendResponse({ ok: true, data: list }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "Save failed"
        })
      );
    return true;
  }

  if (message?.type === "GET_VOCAB") {
    getLocalVocab()
      .then((list) => sendResponse({ ok: true, data: list }))
      .catch(() => sendResponse({ ok: false, data: [] }));
    return true;
  }

  return false;
});
