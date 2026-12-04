# HTML documents

Part of the [architecture overview](../architecture.md).
The page's policy sits with the others in [security.md](security.md), and AI tools write these documents through [ai.md](ai.md).

- **What one is:** a note whose text starts with an HTML doctype (`<!doctype html>`, in any case, after white space or a byte order mark) is an HTML document (`isHtmlDocument` in `src/core/htmlDocument.ts`).
  The kind lives in the text, so it syncs, keeps its versions and authorship, exports and imports with the note and needs no field or migration; a Devot from before shows the page's source as a Markdown note.
  Only the first 1,024 characters are read, so the check costs the same for any length of note.
- **Making one:** an agent writes a whole self-contained page with `create_note` or `update_note`; typing or pasting a page into a note makes one too.
- **Its name:** an untitled document is listed by its `<title>`, else its first `<h1>`, as plain text (`htmlHeadline`), never by its doctype; the list's excerpt is the text the page shows, without its head, scripts or styles (`htmlText`).
  The heading and the excerpt are read from the start of the `<body>`, looked for in the first 500,000 characters, so a long head of styles and scripts hides neither; a script or style the 20,000 characters read cut off shows nothing, and a character reference to half a surrogate pair stays as written.
- **Views** (`shownMode` in `src/renderer/src/viewModes.ts`): the mode control offers Source, Split and Page (`ModeControl.tsx`); Page, and Write reached by its command, show the page, Source shows its text in the editor, Split shows both.
  The note summary ends with HTML page (`summaryText`), so the type shows in the meta line rather than on a control.
  The window watches the text's first characters again once typing pauses (`useHtmlDocument`, 300 ms), so a keystroke never reads the whole text for it.
- **The page** (`src/renderer/src/htmlPage/HtmlPage.tsx`): the note pane frames Devot's page on `devot-plugin://localhost/__page/` (Rust, `src-tauri/src/plugins/serve.rs`; the templates in `src-tauri/page-frame/`) in `<iframe sandbox="allow-scripts">`, an opaque origin.
  That page holds one more sandboxed frame and shows the note's text in it as `srcdoc`, which inherits the page's policy: `default-src 'none'`, inline scripts and styles, images from `data:`, `blob:` and `https:`, media and fonts from `data:` (and `blob:` for media), and no connections, frames, workers, objects, forms or base URL.
  With Settings > Preview > Load Images from the Web off, the note pane frames the page's `local` path, whose policy leaves `https:` out, so the page loads nothing from the web at all; a script could otherwise send what the page holds in an image's address.
  So the document's own scripts run, nothing it does reaches the network except https images (as in a Markdown note), and it cannot navigate, since its links would load a frame the policy refuses.
  It cannot reach the app, Tauri, other notes or the main window: the main window hands the page one port and sends the text over it, and typing in Split redraws the page once it pauses (300 ms).
  On the Mac the main window's web view has WebRTC and resource hints off (`native::content_window_built`), which no content policy governs.
- **Selection and Copy as Prompt:** a small script the page puts after the doctype tells it what the reader selects (at most 20,000 characters, once selecting pauses), and nothing else comes back.
  The inner frame is a light page (`color-scheme: light` on a `Canvas` background in `page.css`), as a browser shows a document that sets no background, so a page written with dark text stays readable in Devot's dark appearance; a page that paints its own background shows it as it is.
  Selecting text in the page brings up Revise ([revising.md](revising.md)); its prompt for an HTML document names the note's ID, quotes the selection and the change, and asks to read the note and write the whole page back.
- **Its length and its meaning:** the word and character counts are of the text the page shows (`htmlReadableText`), and semantic search embeds passages of that text (`src-tauri/src/semantic/html.rs`), never markup, styles or scripts.
  Keyword search reads the note's text as stored, so it also finds a word in the page's source.
  The Markdown mirror writes the document as its `.md` file, text unchanged, so an edit made there comes back as the same document.
- **Leaving Devot** (`notePage` in `src/renderer/src/exporter.ts`): Export as HTML, Copy as HTML, Print, Export as PDF, Share on Web and `devot export` take the document's own text as the page, never the Markdown preview of it.
  Print and PDF lay it out with scripts off and nothing loaded from the web, and the Share on Web viewer runs no script either, so what a page draws with a script is missing there; the exported file is the page as written, and a browser that opens it runs its scripts.
  Export as Markdown writes the same text to a `.md` file, which imports back as the same document.
- **Tests:** `src/core/htmlDocument.test.ts`, `src/core/extract.test.ts` (names and excerpts), `src/renderer/src/cliExport.test.ts` (the page that leaves Devot), `src/core/noteCounts.test.ts`, Rust's `semantic::html` tests, `src/renderer/src/viewModes.test.ts`, the page's routes and policy in Rust's `plugins::serve` tests, and `tests/ui/html-document.spec.ts` (the page runs its scripts without the network, the modes, the summary, following edits, a Markdown note left alone, Revise, the field placed clear of the selection, a redraw clearing the Revise bar, the light page in dark appearance) against the same page served by the UI tests (`tests/ui/htmlPage.ts`).
