# PDF Vocab — Microsoft Edge & Chrome Extension

Look up unfamiliar words directly while reading PDFs or web pages, save them to your personal vocabulary list (and export to a separate `.md`, `.csv`, or `.json` file), and **hover over any saved word inside the PDF** to see its meaning inline.

## Why a Built-in PDF Vocab Reader?

Microsoft Edge's built-in PDF viewer blocks browser extensions from injecting DOM hover tooltips directly into the PDF canvas. To give you true **hover-over-word meanings inside the PDF itself**, PDF Vocab bundles a React + TypeScript **PDF.js Reader** (`viewer.html`) that:

- Automatically opens `.pdf` URLs (toggleable via **Auto-open PDFs** in the popup) or lets you open any local PDF via **Choose PDF File** / drag-and-drop.
- Lets you **select or double-click any word** in the PDF to look up its definition, phonetics, and examples, then save it with one click.
- **Highlights all saved words** across the PDF and displays an instant **hover tooltip** with the saved meaning when you move your mouse over them.
- Also works on regular web pages (`http://*/*`, `https://*/*`) via a content script and right-click context menu.

## Tech Stack

- **Extension Frontend (`extension/`)**: React 18, TypeScript, Vite, `pdfjs-dist`, Manifest V3
- **Backend (`backend/`)**: FastAPI, Python, SQLite + standalone JSON/Markdown/CSV export (`backend/data/vocab_list.json`)

> **Works immediately without the backend too:** If the FastAPI server isn't running, the extension automatically falls back to `chrome.storage.local` + `dictionaryapi.dev` so you can use it right away.

---

## Use Right Away in Microsoft Edge

1. Build the extension (or use the pre-built `extension/dist` folder):
   ```bash
   cd extension
   npm install
   npm run build
   ```
2. Open Microsoft Edge and go to `edge://extensions/`.
3. Enable **Developer mode** (left sidebar).
4. Click **Load unpacked** and select the `extension/dist` folder.
5. *(Optional, for `file:///*.pdf` auto-open)* Click **Details** on **PDF Vocab** and enable **Allow access to file URLs**.
6. Open any PDF in Edge (or click the extension icon → **Open PDF Vocab Reader** and drag-and-drop a local PDF).

---

## Optional: Run the FastAPI + Python Backend

Running the local FastAPI backend persists your vocabulary in SQLite (`backend/data/vocab.db`) and automatically syncs a standalone `backend/data/vocab_list.json` file alongside cached dictionary lookups.

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate      # Windows
# source .venv/bin/activate # macOS / Linux
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

API endpoints:
- `GET /health` — Health check
- `GET /api/define/{word}` — Cached dictionary lookup
- `GET /api/vocab` — List saved words
- `POST /api/vocab` — Save or update a word
- `DELETE /api/vocab/{word}` — Delete a word
- `GET /api/vocab/export?format=md|csv|json` — Download your vocabulary as a separate file
