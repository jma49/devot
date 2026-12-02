import { describe, expect, it } from 'vitest'
import { revisionPrompt, type RevisionLabels } from './revision'

const labels: RevisionLabels = {
  intro: (id) => `Revise note ${id}.`,
  selection: 'The part to change',
  request: 'The change',
  tools: 'Use update_note.',
}

describe('revisionPrompt', () => {
  it('names the note, quotes the selected part and gives the change asked for', () => {
    expect(
      revisionPrompt({ noteId: 'id1', selection: ' Totals\nrow ', request: ' Shorter ' }, labels),
    ).toBe(
      [
        'Revise note id1.',
        '',
        'The part to change:',
        '> Totals',
        '> row',
        '',
        'The change:',
        '> Shorter',
        '',
        'Use update_note.',
      ].join('\n'),
    )
  })

  it('leaves out a selection or a change that is only white space', () => {
    expect(revisionPrompt({ noteId: 'id1', selection: ' \n ', request: '' }, labels)).toBe(
      'Revise note id1.\n\nUse update_note.',
    )
  })
})
