import { describe, expect, it } from 'vitest'
import { shownMode, type Mode } from './viewModes'

const MODES: Mode[] = ['write', 'edit', 'split', 'preview']

describe('shownMode', () => {
  it('shows a Markdown note in the mode chosen', () => {
    for (const mode of MODES) expect(shownMode(mode, false)).toBe(mode)
  })

  it('shows an HTML document as its page in Write and keeps its source in Edit and Split', () => {
    expect(MODES.map((mode) => shownMode(mode, true))).toEqual([
      'preview',
      'edit',
      'split',
      'preview',
    ])
  })
})
