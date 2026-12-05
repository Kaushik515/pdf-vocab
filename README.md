# PDF Vocab: Hover & Save Dictionary (Chrome & Edge extension)

Look up unfamiliar words while reading PDFs or web pages, save them with one click, and **hover over any saved word inside the PDF** to see its meaning inline. Every saved word is kept automatically in one place (**My Words**), ready to copy or save to a file whenever you choose.

| Hover a saved word to recall its meaning | Select a word to look it up and save it |
|---|---|
| ![Hover tooltip in the PDF reader](store-assets/1-hover-to-recall-meaning.png) | ![Lookup popover in the PDF reader](store-assets/2-select-word-to-look-up.png) |
| **My Words: copy or save whenever you like** | **Follows your system's dark mode** |
| ![My Words page](store-assets/3-my-words-copy-or-save.png) | ![Dark mode](store-assets/4-dark-mode.png) |

## Why this exists

People who are starting to read books, and who aren't yet confident with vocabulary, keep stopping to look words up. PDF Vocab keeps that inside the reading flow:

1. **Select** a word in a PDF (or double-click it on a web page) to see its meaning, phonetics and examples. Pick the meaning that fits the sentence.
2. **Save** it with one click. It's stored automatically and permanently in the browser, so there's nothing to download after each reading session.
3. Every saved word is **highlighted** wherever it appears again, and **hovering** shows the meaning you saved.
4. When you're done (today, or after a whole book), open **My Words** to **Copy** the list (all, selected, or one book's words) and paste it anywhere, or **Save as…** a `.txt`, `.md`, `.csv` or `.json` file in the folder you choose.

Browsers' built-in PDF viewers don't let extensions add hover tooltips, so PDF Vocab bundles its own PDF reader (PDF.js). `.pdf` links open in it automatically (toggle it in the popup under ⚙ **Settings**), and you can open local files with **Open PDF** or by drag-and-drop.

---

## Install

### From a release package (end users)
Install from the Chrome Web Store / Edge Add-ons listing once published.

### Load unpacked (testing)
```bash
cd extension
npm ci
npm run build          # Chrome  → extension/.output/chrome-mv3
npm run build:edge     # Edge    → extension/.output/edge-mv3
```
1. Open `edge://extensions` (or `chrome://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and select the `.output/<browser>-mv3` folder.
3. *(Optional, for local `file:///…pdf` files)* In **Details**, turn on **Allow access to file URLs**.

No server, account or setup is needed. Your words are stored in the browser; apart from loading the PDFs you open, only dictionary lookups use the network.

### Browser support
| Browser | Status |
|---|---|
| Microsoft Edge | Supported (end-to-end tested) |
| Google Chrome | Supported (same Manifest V3 build) |
| Brave, Vivaldi, Opera, Arc | Install from the Chrome Web Store (Chromium-based). In Brave, **Save as…** falls back to a normal download. |
| Firefox | Build compiles (`npm run build:firefox`); needs Firefox's data-collection manifest settings and testing before store submission |
| Safari, mobile browsers | Not supported yet |

### Privacy
- Saved words stay **in your browser** (IndexedDB). There's no account, analytics or ads.
- The word you look up is sent to the public dictionaries **dictionaryapi.dev** (and **Wiktionary** if the first one has no answer).
- Nothing else is sent anywhere unless you turn on the optional **Cloud sync** and enter your own server.

---

## Tech stack, and why it fits this product

| Layer | Choice | Why it's the right fit here |
|---|---|---|
| Extension framework | **WXT** (Vite-based, Manifest V3) | Builds each entrypoint correctly for MV3. Content scripts come out as self-contained bundles; v1's hand-rolled Vite config produced a content script with `import` statements that browsers refuse to run. One codebase targets **Chrome, Edge and Firefox**, and `wxt zip` produces store-ready packages. |
| UI | **React + TypeScript** | The popup and reader hold real state (lookups, saved list, zoom, hover). React keeps that manageable, and TypeScript types are shared across the background worker, content script, UI and sync protocol, so a schema change breaks the build instead of production. |
| PDF rendering | **PDF.js (`pdfjs-dist`)** | The de-facto web PDF engine. Its *text layer* gives us real DOM text over the rendered page, which is what makes select-to-lookup and hover-highlights possible. Browser-native viewers don't allow this. |
| Local storage | **IndexedDB via Dexie** + `unlimitedStorage` | **Local-first and automatic**: words are saved the moment you click Save and survive closing the browser (verified). A saved word is about 0.5 KB, so 10,000 words is about 5 MB. `unlimitedStorage` means the browser never evicts them, and it adds no install warning. Dexie's `liveQuery` keeps the popup, reader and My Words in sync across tabs. The schema (UUID ids, `updated_at`, soft-delete `deleted_at`) is **sync-ready**. The dictionary lookup cache is pruned daily; saved words never are. |
| Design | **CSS design tokens** (`lib/theme.css`) | One "reading room" palette shared by every screen: warm paper surfaces, deep-teal actions, amber for saved words, a serif for vocabulary. It follows the OS **light/dark** setting automatically, and every text/background pair meets **WCAG AA** contrast (computed, not eyeballed). Respects "reduce motion". |
| Export | Clipboard + **Save as…** (File System Access API) | Copy as plain list, word – meaning, Markdown, or a table that pastes straight into Excel/Google Sheets. Save as… lets the user pick folder and file name (Chrome/Edge/Opera), with a normal download as fallback elsewhere (e.g. Brave, Firefox). CSV/TSV cells are protected against formula injection. |
| Dictionary | **Pluggable providers**: dictionaryapi.dev → Wiktionary fallback, cached 30 days locally | Free public APIs have no uptime guarantee, so one being down no longer breaks lookups. New providers (offline word list, other languages, a paid API) can be added without touching the UI. |
| Sync backend *(optional)* | **FastAPI + SQLAlchemy 2** (SQLite now, Postgres-ready) | Python/FastAPI gives typed request validation (Pydantic) and auto-generated OpenAPI docs at `/docs`. SQLAlchemy means moving from SQLite to Postgres is a config change. It's **optional** because readers can't be expected to run a server; it exists for the future-scope features below. |
| Tests | **Vitest** (+ fake-indexeddb) and **pytest** | Storage, dictionary parsing/fallback, export, and sync conflict rules are unit-tested; an opt-in test runs the extension's real sync code against a live backend. |

### What this stack is ready for (future scope)
- **Multi-device sync**: already implemented end to end (delta sync with cursor, last-write-wins, deletions sync too). Turn it on in the popup under ⚙ **Settings → Cloud sync** with a server URL and token.
- **Accounts**: every server row is already scoped by `user_id`. Swapping the interim bearer tokens for OAuth/JWT doesn't require a data migration.
- **Spaced-repetition review / quizzes**: add a Dexie table and a popup or reader view; the data is already local and indexed.
- **Firefox**: `npm run build:firefox` already compiles; it needs Firefox's data-collection manifest settings and testing before store submission.
- **More languages / offline dictionary**: add a `DictionaryProvider`.

### Trade-offs we accepted
- Words are stored **per browser profile**. Uninstalling the extension or clearing extension data deletes them, so the UI suggests keeping a backup with **Save as…** (or turning on optional sync).
- `<all_urls>` host permission is required to highlight words on any page, redirect any `.pdf` link into the reader, and fetch cross-origin PDFs. Store reviewers will ask about this, so the justification is in [RELEASE.md](RELEASE.md).
- The reader renders all pages up front. That's fine for typical books and articles, but very large PDFs (hundreds of pages) would benefit from lazy rendering, which is planned.
- PDFs served as downloads (`Content-Type: application/octet-stream`) are downloaded by the browser rather than opened. Open the downloaded file with **Open PDF** in the reader.

---

## Project layout

```
extension/                 WXT + React + TypeScript (the product)
  entrypoints/
    background.ts          service worker: messaging, context menu, .pdf redirect, sync + daily cache cleanup
    content.ts             web-page highlighter + double-click lookup
    popup/                 toolbar popup (quick lookup, saved list, Copy all, settings, sync)
    viewer/                bundled PDF.js reader (viewer.html)
    words/                 "My Words" page: search, filter by book, select, Copy, Save as…
  lib/
    db.ts                  Dexie schema + repository (save / soft-delete / migrate v1 data)
    dictionary.ts          provider chain + cache
    sync.ts                optional cloud sync client
    export.ts              copy formats + Save as… (txt / md / csv / json; formula-injection safe)
    theme.css              design tokens: palette, light/dark, buttons, inputs
    text.ts                dependency-free helpers (safe for content scripts)
  tests/                   Vitest
store-assets/              1280×800 store screenshots (light + dark), also used in this README
RELEASE.md                 store release checklist, permission justifications, sign-off items
dev_thoughts.md            the original idea note
backend/                   OPTIONAL sync service (FastAPI)
  app/                     main, config, auth, models, routers/{sync,vocab,define}
  tests/                   pytest
```

## Development

```bash
# Extension
cd extension
npm ci
npm run dev:edge        # launches Edge with the extension + hot reload (use `npm run dev` for Chrome)
                        # Recent Chrome versions block extensions loaded from the command line; if it doesn't
                        # appear, load the dev build folder in .output/ via chrome://extensions → Load unpacked
npm test                # unit tests
npm run compile         # type-check

# Optional backend
cd backend
python -m venv .venv
.venv\Scripts\activate                  # Windows  (source .venv/bin/activate on macOS/Linux)
pip install -r requirements-dev.txt
copy .env.example .env                  # then set PDFVOCAB_API_TOKENS (see file for how to generate)
uvicorn app.main:app --port 8000        # API docs at http://localhost:8000/docs
pytest -q
```

End-to-end sync test (extension code against a running backend):
```bash
cd extension
PDFVOCAB_IT_URL=http://localhost:8000 PDFVOCAB_IT_TOKEN=<API_TOKEN> npx vitest run sync.integration
```

### Backend API (v1)
All routes except `/health` require `Authorization: Bearer <API_TOKEN>`. CORS only allows browser-extension origins.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check |
| POST | `/api/v1/sync` | Push changes, pull changes since `cursor` (paged, `has_more`) |
| GET | `/api/v1/vocab?q=&limit=&offset=` | List saved words |
| GET | `/api/v1/vocab/export?format=md\|csv\|json` | Download vocabulary file |
| GET | `/api/v1/define/{word}` | Cached dictionary lookup |

## Releasing
See [RELEASE.md](RELEASE.md) for the build → smoke test → store submission steps, the permission justifications to paste into the store forms, and the items that need sign-off (privacy policy, listing text, publisher account).

## Upgrading from v1
On first run, v2 automatically moves words saved by v1 (in `chrome.storage.local`) into the new IndexedDB store. The old backend's `vocab.db` isn't migrated automatically. To keep it, export it from v1 first, or ask for a one-off import script.
