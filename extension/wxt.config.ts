import { defineConfig } from "wxt";

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // Keep auto-imports off so every dependency is explicit and greppable.
  imports: false,
  manifest: {
    name: "PDF Vocab - Hover & Save Dictionary",
    description:
      "Look up word meanings in PDFs and web pages, save them to your vocabulary list, and hover over saved words to see meanings inline.",
    // unlimitedStorage: saved words live in IndexedDB permanently and are never
    // evicted by the browser under storage pressure. No install warning.
    permissions: ["storage", "unlimitedStorage", "contextMenus", "alarms"],
    // <all_urls> is needed to (a) run the highlighter on web pages,
    // (b) read tab URLs to redirect .pdf links into the bundled reader, and
    // (c) let the PDF.js reader fetch cross-origin PDFs.
    host_permissions: ["<all_urls>"],
    action: { default_title: "PDF Vocab" },
    web_accessible_resources: [
      { resources: ["viewer.html"], matches: ["<all_urls>"] }
    ]
  }
});
