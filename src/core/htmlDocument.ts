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
const BODY = /<body(?![a-z0-9-])/i
// Markup inside a word (`data<b>base</b>`) leaves it one word; any other tag ends it.
const INLINE = new Set(
  'a abbr b bdi bdo cite code del dfn em font i ins kbd mark q s samp small span strong sub sup time u var wbr'.split(
    ' ',
  ),
)
const HIDDEN = new Set(['script', 'style', 'template', 'head', 'svg', 'noscript'])
const TAG_NAME = /^<\/?([a-z][a-z0-9-]*)/i
const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i
const H1 = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** Where the tag that starts at `at` ends: a `>` inside a quoted attribute does not end it. */
function tagEnd(html: string, at: number): number {
  let quote = ''
  for (let i = at; i < html.length; i++) {
    const c = html[i]!
    if (quote !== '') {
      if (c === quote) quote = ''
    } else if (c === '>') return i + 1
    else if (c === '"' || c === "'") quote = c
  }
  return html.length
}

/**
 * The text without its tags, comments and hidden elements. Every step consumes what it read, so a
 * page of unclosed tags costs one pass; an element cut off before its end tag is hidden to the end.
 */
function withoutMarkup(html: string): string {
  const parts: string[] = []
  let at = 0
  for (;;) {
    const open = html.indexOf('<', at)
    if (open === -1) break
    parts.push(html.slice(at, open))
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4)
      parts.push(' ')
      at = end === -1 ? html.length : end + 3
    } else if (!/[a-z/!?]/i.test(html.charAt(open + 1))) {
      parts.push('<')
      at = open + 1
    } else {
      const name = (TAG_NAME.exec(html.slice(open, open + 32))?.[1] ?? '').toLowerCase()
      if (!INLINE.has(name)) parts.push(' ')
      at = tagEnd(html, open)
      if (HIDDEN.has(name) && html[open + 1] !== '/') {
        const close = new RegExp(`</${name}(?![a-z0-9-])`, 'gi')
        close.lastIndex = at
        const found = close.exec(html)
        at = found ? tagEnd(html, found.index) : html.length
      }
    }
  }
  parts.push(html.slice(at))
  return parts.join('')
}

function plain(html: string): string {
  return withoutMarkup(html)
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
  return body ? tagEnd(html, body.index) : 0
}

function bodyStart(html: string): string {
  const from = bodyAt(html)
  return html.slice(from, from + SCAN_CHARS)
}

/** The text a reader sees at the start of the page, without its head, scripts or styles. */
export function htmlText(html: string): string {
  return plain(bodyStart(html))
}

/** All the text a reader sees on the page, for its length. */
export function htmlReadableText(html: string): string {
  return plain(html.slice(bodyAt(html)))
}
