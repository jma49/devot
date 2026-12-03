# Revising a selection

Part of the [architecture overview](../architecture.md).
The AI provider's side is Edit with AI in [ai.md](ai.md); HTML documents are in [html-documents.md](html-documents.md).

- **What it is:** select part of a note, say how it should change, and the request goes where it can be done with the most context.
  The same field serves Markdown notes and HTML documents, and every change comes back through a review the user accepts or undoes.
- **The field** (`src/renderer/src/editor/ReviseField.tsx`): the selection toolbar's last button, Revise (a speech bubble, SF Symbol `text.bubble`, Lucide `message-square-text`, Kubai `message-square`), grows the toolbar in place into a field with a Send button and, under it, where the request goes.
  The bar keeps its notch on the selection and its glass, takes its own height and at most 400 pixels of the editor's width (`FormatToolbar.tsx`), and the selection stays as it was while the field has focus.
  Return sends, Escape gives the buttons back, and either way focus returns to the editor; an input method's Return never sends.
  The field brings its own sheet, adopted by the root it is drawn in (the editor's shadow root or the document), so the editor and the HTML page draw it from one set of rules.
- **On an HTML page** (`src/renderer/src/htmlPage/HtmlPage.tsx`): selecting text in the page brings up a glass bar with one button, Revise, above the selection (below it when there is no room above, `placeReviseBar`), which grows into the same field.
  The page sends the selection's text and box as they change or the page scrolls (`src-tauri/page-frame/page.js`); clearing the selection takes the bar away.
  Its route today is Copy as Prompt, with the HTML document's prompt.
- **Where it goes** (`ReviseRoute` in `src/renderer/src/revise.ts`): a native menu under the route line lists the ways open to the note, ticked at the current one, and the route last used is the default for the rest of the session.
  - **AI Provider:** the Edit with AI sheet opens with the change as its custom instruction, asked at once (`AiEditStart.prompt`), and its proposal is reviewed and accepted there as one undoable edit.
    It is offered wherever Edit with AI is, and the sheet says why when the notebook's AI access or the licence refuses it.
  - **Copy as Prompt:** puts on the clipboard a prompt that names the note's ID, quotes the selection and the change, and asks for `read_note` and `update_note` (`revisionPrompt` in `src/core/revision.ts`); the route line says Copied, then the buttons come back.
- **The prompt** (`revisionPrompt`): the same text for every route that hands the request to an agent, with only its first line and its tool line differing between a note and an HTML document.
- **Tests:** `src/core/revision.test.ts`, `src/renderer/src/htmlPage/placeBar.test.ts`, the Revise tests in `tests/ui/ai-edit.spec.ts` (the field grows from the toolbar, a change sent to the AI provider is reviewed and applied, Escape keeps the selection, Copy as Prompt) and in `tests/ui/html-document.spec.ts` (Revise over a page selection copies its prompt, Escape, clearing the selection).
