// An HTML document is a note whose text is a whole HTML page: it starts with `<!doctype html>`.
// The kind lives in the text, so it syncs, versions and exports with it and needs no field or
// migration; a Devot that predates it shows the page's source (docs/specs/html-documents.md).

const DOCTYPE = /^\uFEFF?\s*<!doctype\s+html[\s>]/i
/** Only the first characters are read, so a check costs the same for any length of note. */
const HEAD_CHARS = 1024

export function isHtmlDocument(text: string): boolean {
  return DOCTYPE.test(text.slice(0, HEAD_CHARS))
}

const SCAN_CHARS = 20_000
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i
const H1 = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i
const HIDDEN = /<(script|style|template|head|svg|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function plain(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    })
    .replace(/\s+/g, ' ')
    .trim()
}

/** What an untitled HTML document is listed as: its `<title>`, else its first `<h1>`. */
export function htmlHeadline(html: string): string {
  const head = html.slice(0, SCAN_CHARS)
  for (const pattern of [TITLE, H1]) {
    const found = pattern.exec(head)
    const text = found ? plain(found[1]!) : ''
    if (text !== '') return text
  }
  return ''
}

/** The text a reader sees at the start of the page, without its head, scripts or styles. */
export function htmlText(html: string): string {
  return plain(html.slice(0, SCAN_CHARS).replace(HIDDEN, ' '))
}

export interface PromptLabels {
  intro: (title: string, id: string) => string
  selection: string
  ask: string
}

/** What Copy as Prompt puts on the clipboard: enough for an agent with Devot's MCP tools to read and revise the note. */
export function revisionPrompt(
  note: { id: string; title: string },
  labels: PromptLabels,
  selection = '',
): string {
  const lines = [labels.intro(note.title, note.id)]
  const picked = selection.trim()
  if (picked) lines.push('', `${labels.selection}:`, quote(picked))
  lines.push('', labels.ask)
  return lines.join('\n')
}

const quote = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
