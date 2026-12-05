# Release checklist: v2.0.0

## 1. Build and verify
```bash
cd extension
npm ci
npm run compile && npm test
npm run zip          # → .output/pdf-vocab-extension-2.0.0-chrome.zip
npm run zip:edge     # → .output/pdf-vocab-extension-2.0.0-edge.zip
```
Manual smoke test (load the unpacked `.output/edge-mv3` folder in a clean profile):
- [ ] Open a `.pdf` link → it opens in **PDF Vocab Reader**
- [ ] Select a word → definition popover → **Save** → word is highlighted exactly on the printed text; hovering shows the meaning
- [ ] Close the browser completely, reopen → popup and **My Words** still list the word
- [ ] Popup → **Copy all** → paste into Notepad shows "word (pos) – meaning" lines
- [ ] **My Words** → filter by book, tick some words → **Copy** / **Save as…** (dialog lets you choose folder and name)
- [ ] Switch Windows to dark mode → popup, reader and My Words switch to the dark theme
- [ ] On a normal web page, the saved word is highlighted and the hover tooltip works; double-click lookup works
- [ ] Right-click a selection → **Look up & Save** adds the word
- [ ] Popup → ⚙ Settings → **Cloud sync** is off by default; no sync badge is shown

## 2. Store submission (needs the publisher's developer accounts)
| Store | Upload | Dashboard |
|---|---|---|
| Microsoft Edge Add-ons | `pdf-vocab-extension-2.0.0-edge.zip` | Partner Center → Edge |
| Chrome Web Store | `pdf-vocab-extension-2.0.0-chrome.zip` | Chrome Web Store Developer Dashboard |

Both stores review submissions before they go live, so "release today" means *submitted today*. Public availability depends on store review, and we don't control how long that takes.

### Permission justifications (paste into the store form)
- **storage**: Saves the user's settings on their device.
- **unlimitedStorage**: Keeps the user's saved vocabulary permanently on their device (IndexedDB) so the browser never deletes it under storage pressure. Data stays local.
- **contextMenus**: Adds "Look up & Save" to the right-click menu for selected text.
- **alarms**: Runs the optional, user-enabled cloud sync periodically. It does nothing while sync is off.
- **Host permission `<all_urls>`**:
  1. Highlights the user's saved words, and enables double-click lookup, on the pages they read.
  2. Detects `.pdf` links and opens them in the extension's PDF reader (browser PDF viewers don't allow extensions to add word tooltips).
  3. Lets the reader download PDFs from any site the user opens.

  The extension doesn't collect or transmit browsing history.

### Data-use disclosure (draft: verify before submitting)
- Words the user looks up are sent to the public dictionary services **dictionaryapi.dev** and **en.wiktionary.org** to fetch definitions.
- Saved vocabulary is stored **locally** in the browser (IndexedDB).
- It's sent to a server **only** if the user enables sync and enters a server URL and token. In that case it goes only to that server.
- No analytics, ads or selling of data.

## 3. Items that need sign-off before submission
- [ ] **Privacy policy URL.** Both stores require one for an extension with these permissions. Use the disclosure above as a starting draft; **it needs review by your legal/privacy owner**, and it must be hosted at a public URL.
- [ ] **Store listing assets.** Screenshots ready in [`store-assets/`](store-assets/) (four at 1280×800, light and dark). The 128×128 icon is `extension/public/icon-128.png`. Still needed: a short and a long description. The sample words and file names in the screenshots are illustrative, so replace them if you prefer.
- [ ] **Publisher name / branding.** Confirm under which account and name this is published.
- [ ] **Third-party API terms.** Confirm that dictionaryapi.dev and Wiktionary (CC BY-SA content) terms allow this use and whether attribution is required in the UI or listing.
- [ ] **Sync backend.** Not needed for launch. If offered later, host it behind HTTPS with real tokens, and switch the rev counter to a DB sequence before running multiple workers (see `backend/app/routers/sync.py`).
