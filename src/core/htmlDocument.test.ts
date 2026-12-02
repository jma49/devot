import { describe, expect, it } from 'vitest'
import {
  htmlHeadline,
  htmlText,
  isHtmlDocument,
  revisionPrompt,
  type PromptLabels,
} from './htmlDocument'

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

describe('revisionPrompt', () => {
  const labels: PromptLabels = {
    intro: (title, id) => `Revise "${title}" (${id})`,
    selection: 'Change this part',
    ask: 'Use update_note.',
  }

  it('names the note and quotes the selected part', () => {
    expect(revisionPrompt({ id: 'id1', title: 'Plan' }, labels, ' Totals\nrow ')).toBe(
      [
        'Revise "Plan" (id1)',
        '',
        'Change this part:',
        '> Totals',
        '> row',
        '',
        'Use update_note.',
      ].join('\n'),
    )
  })

  it('leaves out a selection that is only white space', () => {
    expect(revisionPrompt({ id: 'id1', title: 'Plan' }, labels, ' \n ')).toBe(
      'Revise "Plan" (id1)\n\nUse update_note.',
    )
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
