import { defineBackground } from "wxt/utils/define-background";
import { listWords, migrateLegacyStorage, pruneDefinitionCache, saveWord } from "@/lib/db";
import { lookupWord } from "@/lib/dictionary";
import { VOCAB_CHANGED, type Request, type Response } from "@/lib/messages";
import { getSettings } from "@/lib/settings";
import { syncNow } from "@/lib/sync";

const CONTEXT_MENU_ID = "pdf-vocab-lookup";
const SYNC_ALARM = "pdf-vocab-sync";
const SYNC_PERIOD_MIN = 15;
const MAINTENANCE_ALARM = "pdf-vocab-maintenance";

function isPdfUrl(url: string): boolean {
  if (!/^(https?|file):/i.test(url)) return false; // never touch extension/internal pages
  const clean = (url.split(/[?#]/)[0] ?? "").toLowerCase();
  return clean.endsWith(".pdf");
}

/** Tell every tab's content script to refresh its highlights. */
async function broadcastVocabChanged(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    chrome.tabs.sendMessage(tab.id, { type: VOCAB_CHANGED }).catch(() => undefined);
  }
}

async function syncIfEnabled(): Promise<void> {
  const settings = await getSettings();
  if (!settings.syncEnabled) return;
  const result = await syncNow(settings);
  if (!result.ok) console.warn("[pdf-vocab] sync failed:", result.error);
  else if (result.pulled > 0) await broadcastVocabChanged();
}

/** Alarms may not survive a browser restart; create them if missing (without resetting existing timers). */
async function ensureAlarms(): Promise<void> {
  if (!(await chrome.alarms.get(SYNC_ALARM))) {
    await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_PERIOD_MIN });
  }
  if (!(await chrome.alarms.get(MAINTENANCE_ALARM))) {
    await chrome.alarms.create(MAINTENANCE_ALARM, { periodInMinutes: 24 * 60, delayInMinutes: 1 });
  }
}

async function handle(msg: Request): Promise<unknown> {
  switch (msg.type) {
    case "LOOKUP_WORD":
      return lookupWord(String(msg.word ?? ""));
    case "SAVE_WORD": {
      await saveWord(msg.payload);
      void broadcastVocabChanged();
      void syncIfEnabled();
      return listWords();
    }
    case "GET_VOCAB":
      return listWords();
    default:
      throw new Error("Unknown message type");
  }
}

export default defineBackground({
  type: "module",
  main() {
    void ensureAlarms().catch((err) => console.warn("[pdf-vocab] alarm setup failed", err));

    chrome.runtime.onInstalled.addListener(() => {
      // removeAll first: onInstalled also fires on update, and duplicate ids throw.
      chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
          id: CONTEXT_MENU_ID,
          title: 'Look up & Save "%s" in PDF Vocab',
          contexts: ["selection"]
        });
      });
      void migrateLegacyStorage()
        .then((n) => n && console.info(`[pdf-vocab] migrated ${n} words from v1 storage`))
        .catch((err) => console.error("[pdf-vocab] legacy migration failed", err));
    });

    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === SYNC_ALARM) void syncIfEnabled();
      if (alarm.name === MAINTENANCE_ALARM) {
        void pruneDefinitionCache().catch((err) => console.warn("[pdf-vocab] cache prune failed", err));
      }
    });

    // Redirect .pdf navigations into the bundled reader (browser PDF viewers block extensions).
    chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
      // A tab opened directly on a URL may only report status "loading" (no
      // changeInfo.url), so fall back to tab.url while loading.
      if (!changeInfo.url && changeInfo.status !== "loading") return;
      const url = changeInfo.url ?? tab.url;
      if (!url || !isPdfUrl(url)) return;
      const settings = await getSettings();
      if (!settings.autoOpenPdfs) return;
      const viewerUrl = chrome.runtime.getURL(`/viewer.html?file=${encodeURIComponent(url)}`);
      chrome.tabs.update(tabId, { url: viewerUrl }).catch(() => undefined);
    });

    chrome.contextMenus.onClicked.addListener(async (info, tab) => {
      if (info.menuItemId !== CONTEXT_MENU_ID || !info.selectionText) return;
      try {
        const def = await lookupWord(info.selectionText);
        const first = def.meanings[0];
        if (!first) return;
        await saveWord({
          word: def.word,
          meaning: first.definition,
          part_of_speech: first.partOfSpeech,
          phonetic: def.phonetic,
          example: first.example,
          source_title: tab?.title ?? "Browser",
          source_url: tab?.url ?? "",
          context_sentence: ""
        });
        void broadcastVocabChanged();
        void syncIfEnabled();
      } catch (err) {
        console.warn("[pdf-vocab] context-menu lookup failed", err);
      }
    });

    chrome.runtime.onMessage.addListener((message: Request, sender, sendResponse) => {
      // Only accept messages from this extension's own pages/content scripts.
      if (sender.id !== chrome.runtime.id) return false;
      handle(message)
        .then((data) => sendResponse({ ok: true, data } satisfies Response<unknown>))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : "Request failed"
          } satisfies Response<unknown>)
        );
      return true; // keep channel open for async response
    });
  }
});
