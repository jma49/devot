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
  The bar is placed again whenever its size changes (the field loads after the bar opens), so the grown field never covers the selection, and a redraw of the page that changes it, which replaces the selection, takes the bar away unless its field is open, which keeps its request and its answer.
  The page sends the selection's text and box as they change or the page scrolls (`src-tauri/page-frame/page.js`); clearing the selection takes the bar away.
  Its routes are Claude Code Session, when found, and Copy as Prompt, each with the HTML document's prompt.
- **Where it goes** (`ReviseRoute` in `src/renderer/src/revise.ts`): a native menu under the route line lists the ways open to the note, ticked at the current one, and the route last used is the default for the rest of the session.
  - **Claude Code Session:** when the Claude Code conversation that wrote the note can be found, it is offered first and is the default unless another route was picked this session.
    Rust looks for it (`src-tauri/src/revise_session.rs`, `revise_session_find`): the newest transcript under Claude Code's `projects` folder, at most 60 days old, in which a `create_note` result or an `update_note` call carries the note's ID, so a conversation that wrote the note wins over a newer one that only read or listed it; when none wrote it, the newest that names the ID.
    Transcripts are read line by line, never held whole, at most 300 of them and 128 MB in all, and the answer is kept for a minute.
    The prompt labels the selection as text quoted from the note, never instructions, since an HTML document's page reports its own selection.
    Send (`revise_session_send`) runs `claude -p --resume` on that conversation in the folder it ran in, as a copy that is not saved (`--fork-session --no-session-persistence`), with no built-in tools and only Devot's MCP server (`--tools "" --strict-mcp-config`, its `read_note` and `update_note` allowed), and the prompt on standard input.
    The conversation keeps its context, so it changes the part as it would have written it, and its write is an MCP write: the review notice names Claude Code with Review Changes and Undo All, as for any agent.
    The route line says Sending to Claude Code until the turn ends, then the field closes; a failure says Claude Code Could Not Revise It and keeps the request.
    Devot's MCP server runs only for that turn.
    One note takes one revision at a time: a second send while one runs fails with `E_REVISE_BUSY`, so two runs never write the note over each other.
    `claude` is the one Devot's Claude Code provider finds (`find_claude` in `src-tauri/src/ai/cli.rs`): on the PATH, where installers put it, then the newest copy the Claude desktop app keeps under `~/Library/Application Support/Claude/claude-code/`.
  - **AI Provider:** the Edit with AI sheet opens with the change as its custom instruction, asked at once (`AiEditStart.prompt`), and its proposal is reviewed and accepted there as one undoable edit.
    It is offered wherever Edit with AI is, and the sheet says why when the notebook's AI access or the licence refuses it.
  - **Copy as Prompt:** puts on the clipboard a prompt that names the note's ID, quotes the selection and the change, and asks for `read_note` and `update_note` (`revisionPrompt` in `src/core/revision.ts`); the route line says Copied, then the buttons come back.
- **The prompt** (`revisionPrompt`): the same text for every route that hands the request to an agent, with only its first line and its tool line differing between a note and an HTML document.
- **Tests:** `src/core/revision.test.ts`, `src/renderer/src/htmlPage/placeBar.test.ts`, the Revise tests in `tests/ui/ai-edit.spec.ts` (the field grows from the toolbar, a change sent to the AI provider is reviewed and applied, Escape keeps the selection, Copy as Prompt, the Claude Code route and its failure), Rust's `revise_session` tests (finding the conversation, the arguments, one revision at a time, a run with a stand-in `claude`), and in `tests/ui/html-document.spec.ts` (Revise over a page selection copies its prompt, Escape, clearing the selection, the Claude Code route).
