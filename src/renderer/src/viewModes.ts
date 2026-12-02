export type Mode = 'write' | 'edit' | 'split' | 'preview'

/** Write and Edit show the editor alone; Write hides the Markdown marks of the lines without the caret. */
export const editorOnly = (mode: Mode): mode is 'write' | 'edit' =>
  mode === 'write' || mode === 'edit'

/** An HTML document has no Markdown marks to hide: in Write it shows as its page, as in Preview. */
export const shownMode = (mode: Mode, htmlDocument: boolean): Mode =>
  htmlDocument && mode === 'write' ? 'preview' : mode
