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
/** A self-contained page may carry a long head of styles and scripts: the body is looked for this far in. */
const BODY_SCAN_CHARS = 500_000
// A `>` inside a quoted attribute does not end its tag.
const ATTRS = String.raw`(?:"[^"]*"|'[^']*'|[^'">])*`
const BODY = new RegExp(`<body\\b${ATTRS}>`, 'i')
const TAG = new RegExp(`<${ATTRS}>`, 'g')
// Markup inside a word (`data<b>base</b>`) leaves it one word; any other tag ends it.
const INLINE_TAG = new RegExp(
  `</?(?:a|abbr|b|bdi|bdo|cite|code|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)\\b${ATTRS}>`,
  'gi',
)
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i
const H1 = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i
// One the scan cuts off before its end tag is hidden to the end of what is read.
const HIDDEN = /<(script|style|template|head|svg|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi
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
    .replace(INLINE_TAG, '')
    .replace(TAG, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      // A surrogate alone is no character, and JSON with one is refused on its way to Rust.
      const scalar = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
      return scalar ? String.fromCodePoint(code) : whole
    })
    .replace(/\s+/g, ' ')
    .trim()
}

/** What an untitled HTML document is listed as: its `<title>`, else its first `<h1>`. */
export function htmlHeadline(html: string): string {
  for (const [pattern, part] of [
    [TITLE, html.slice(0, SCAN_CHARS)],
    [H1, bodyStart(html)],
  ] as const) {
    const found = pattern.exec(part)
    const text = found ? plain(found[1]!) : ''
    if (text !== '') return text
  }
  return ''
}

/** Where the page's body starts; 0 when it has no `<body>` tag. */
function bodyAt(html: string): number {
  const body = BODY.exec(html.slice(0, BODY_SCAN_CHARS))
  return body ? body.index + body[0].length : 0
}

function bodyStart(html: string): string {
  const from = bodyAt(html)
  return html.slice(from, from + SCAN_CHARS)
}

/** The text a reader sees at the start of the page, without its head, scripts or styles. */
export function htmlText(html: string): string {
  return plain(bodyStart(html).replace(HIDDEN, ' '))
}

/** All the text a reader sees on the page, for its length. */
export function htmlReadableText(html: string): string {
  return plain(html.slice(bodyAt(html)).replace(HIDDEN, ' '))
}
