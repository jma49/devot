import { describe, expect, it } from 'vitest'
import { htmlHeadline, htmlText, isHtmlDocument } from './htmlDocument'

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
})

describe('htmlText', () => {
  it('is what the page shows, without its head, scripts or styles', () => {
    const html =
      '<!doctype html><html><head><title>T</title><style>p{}</style></head><body><script>x()</script><h1>Plan</h1><!-- note --><p>A&nbsp;&lt;B&gt; &#x4e2d;</p></body></html>'
    expect(htmlText(html)).toBe('Plan A <B> \u4e2d')
  })
})
