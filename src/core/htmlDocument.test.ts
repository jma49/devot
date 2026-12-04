import { describe, expect, it } from 'vitest'
import { htmlHeadline, htmlReadableText, htmlText, isHtmlDocument } from './htmlDocument'
import { expectWithinBudget } from '../../tests/support/budget'

const page = () => '<!doctype html>\n<html><head></head><body><p>Hi</p></body></html>'

describe('isHtmlDocument', () => {
  it('is a note whose text starts with an HTML doctype, in any case, after spaces or a BOM', () => {
    expect(isHtmlDocument(page())).toBe(true)
    expect(isHtmlDocument('<!DOCTYPE HTML><p>x')).toBe(true)
    expect(isHtmlDocument('\uFEFF\n  <!doctype html>')).toBe(true)
  })

  it('is not Markdown, HTML further down, or another doctype', () => {
    expect(isHtmlDocument('# Notes\n\n<!doctype html>')).toBe(false)
    expect(isHtmlDocument('<html><body></body></html>')).toBe(false)
    expect(isHtmlDocument('<!doctype htmlx>')).toBe(false)
    expect(isHtmlDocument('<!doctype svg>')).toBe(false)
    expect(isHtmlDocument('')).toBe(false)
  })

  it('reads only the head of a long note', () => {
    expect(isHtmlDocument(`${' '.repeat(2000)}<!doctype html>`)).toBe(false)
    expect(isHtmlDocument(`<!doctype html>${'x'.repeat(5_000_000)}`)).toBe(true)
  })
})

describe('htmlHeadline', () => {
  it('is the title, else the first h1, as plain text', () => {
    expect(htmlHeadline('<!doctype html><title> Q4 &amp; <b>plan</b> </title><h1>Other</h1>')).toBe(
      'Q4 & plan',
    )
    expect(htmlHeadline('<!doctype html><title> </title><h1 class="x">Q4 <em>plan</em></h1>')).toBe(
      'Q4 plan',
    )
    expect(htmlHeadline('<!doctype html><p>No heading</p>')).toBe('')
  })

  it('finds the first h1 after a head longer than the scan', () => {
    const head = `<head><style>${'p{margin:0}'.repeat(4000)}</style></head>`
    expect(htmlHeadline(`<!doctype html><html>${head}<body><h1>Plan</h1></body></html>`)).toBe(
      'Plan',
    )
  })

  it('never makes half a surrogate pair from a character reference', () => {
    expect(htmlHeadline('<!doctype html><title>a&#xD800;b&#57343;c&#x1F600;</title>')).toBe(
      'a&#xD800;b&#57343;c\u{1F600}',
    )
  })
})

describe('htmlText', () => {
  it('is what the page shows, without its head, scripts or styles', () => {
    const html =
      '<!doctype html><html><head><title>T</title><style>p{}</style></head><body><script>x()</script><h1>Plan</h1><!-- note --><p>A&nbsp;&lt;B&gt; &#x4e2d;</p></body></html>'
    expect(htmlText(html)).toBe('Plan A <B> \u4e2d')
  })

  it('starts at the body, however long the head is', () => {
    const head = `<head><title>T</title><style>${'p{margin:0}'.repeat(4000)}</style></head>`
    expect(htmlText(`<!doctype html><html>${head}<body><p>Shown</p></body></html>`)).toBe('Shown')
  })

  it('shows nothing of a script or style the scan cuts off', () => {
    const html = `<!doctype html><p>Shown</p><script>${'let a = 1;'.repeat(4000)}</script>`
    expect(htmlText(html)).toBe('Shown')
    expect(htmlText(`<!doctype html><style>${'p{margin:0}'.repeat(4000)}</style>`)).toBe('')
  })
})

describe('htmlReadableText', () => {
  it('keeps a word whole across inline markup and a quoted > inside its tag', () => {
    const html =
      '<!doctype html><body class="a > b"><p title="a > b">data<strong class=\'x>y\'>base</strong></p><p>next<br>line</p>'
    expect(htmlReadableText(html)).toBe('database next line')
  })

  it('reads a < that starts no tag as text and a script only to its own end tag', () => {
    const html =
      '<!doctype html><body><p>1 < 2</p><head-line>kept</head-line><script>const tag = "</scripture>"; const noise = 1</script><p>Visible</p>'
    expect(htmlReadableText(html)).toBe('1 < 2 kept Visible')
  })

  it('reads a page of unclosed tags in one pass', (context) => {
    const started = performance.now()
    htmlReadableText(`<!doctype html><body>${'<a '.repeat(200_000)}`)
    htmlReadableText(`<!doctype html><body>${'<script '.repeat(100_000)}`)
    htmlReadableText(`<!doctype html><body>${'<!-- '.repeat(200_000)}`)
    expectWithinBudget(context, performance.now() - started, 1000)
  })
})
