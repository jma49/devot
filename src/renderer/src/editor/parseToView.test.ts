// @vitest-environment happy-dom
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectWithinBudget } from '../../../../tests/support/budget'
import { noteMarkdown } from './markdown'
import { parseToView } from './parseToView'

// How far each slice that found the parse short of its target finished it.
const finished = vi.hoisted((): number[] => [])

vi.mock('@codemirror/language', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@codemirror/language')>()
  return {
    ...actual,
    ensureSyntaxTree: vi.fn<typeof actual.ensureSyntaxTree>((state, upto, timeout) => {
      const short = !actual.syntaxTreeAvailable(state, upto)
      const tree = actual.ensureSyntaxTree(state, upto, timeout)
      if (short && tree) finished.push(tree.length)
      return tree
    }),
  }
})

const slices = vi.mocked(ensureSyntaxTree)

const SECTION =
  '## Part\n\nSome **bold** prose and a [link](https://example.com).\n\n- a list\n- [ ] a task\n\n'

const note = (size: number) => SECTION.repeat(Math.ceil(size / SECTION.length))

const views: EditorView[] = []
afterEach(() => {
  views.splice(0).forEach((view) => view.destroy())
  vi.useRealTimers()
  slices.mockClear()
  finished.splice(0)
})

function opened(doc: string): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [noteMarkdown, parseToView] }),
    parent: document.body,
  })
  views.push(view)
  return view
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** How long `done` took to hold, waiting at most 5 s. */
async function timeUntil(done: () => boolean): Promise<number> {
  const start = performance.now()
  while (!done() && performance.now() - start < 5_000) await pause(2)
  expect(done()).toBe(true)
  return performance.now() - start
}

// CodeMirror's own parse worker would get there too, but only after its pause: the budget holds the
// plugin to well before that, and a slice that finished the parse shows the plugin got it there.
const BEFORE_CODEMIRROR_MS = 400

const parsedTo = (view: EditorView) => syntaxTree(view.state).length

/** Whether one of the plugin's slices did the parsing that got it as far as `to`. */
const sliceReached = (to: number) => finished.some((length) => length >= to)

describe('parsing toward where the view jumped', () => {
  it('styles a part the parser had not reached, then works as far ahead as the parser does, and no further', async (context) => {
    const doc = note(300_000)
    const view = opened(doc)
    view.dispatch({ selection: EditorSelection.cursor(150_000), scrollIntoView: true })
    expect(parsedTo(view)).toBeLessThan(view.viewport.to)
    const goal = view.viewport.to + 100_000
    const took = await timeUntil(() => parsedTo(view) >= goal)
    expect(sliceReached(goal)).toBe(true)
    expectWithinBudget(context, took, BEFORE_CODEMIRROR_MS)
    await pause(20)
    expect(parsedTo(view)).toBeLessThan(doc.length)
  })

  it('follows the view when it jumps again before the parse got there', async (context) => {
    const doc = note(300_000)
    const view = opened(doc)
    view.dispatch({ selection: EditorSelection.cursor(120_000), scrollIntoView: true })
    view.dispatch({ selection: EditorSelection.cursor(doc.length), scrollIntoView: true })
    const took = await timeUntil(() => parsedTo(view) === doc.length)
    expect(sliceReached(doc.length)).toBe(true)
    expectWithinBudget(context, took, BEFORE_CODEMIRROR_MS)
  })

  it('leaves a note alone while its view is parsed', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const view = opened(note(2_500))
    view.dispatch({
      selection: EditorSelection.cursor(view.state.doc.length),
      scrollIntoView: true,
    })
    vi.advanceTimersByTime(1_000)
    expect(slices).not.toHaveBeenCalled()
  })

  it('stops when the editor closes', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const view = opened(note(300_000))
    view.dispatch({ selection: EditorSelection.cursor(250_000), scrollIntoView: true })
    for (let timer = 0; timer < 10 && slices.mock.calls.length === 0; timer++)
      vi.advanceTimersToNextTimer()
    expect(slices).toHaveBeenCalledOnce()
    view.destroy()
    vi.advanceTimersByTime(1_000)
    expect(slices).toHaveBeenCalledOnce()
  })

  it('parses on only once keys have paused for 100 ms', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const view = opened(note(1_000_000))
    const type = () => view.dispatch({ changes: { from: view.state.doc.length, insert: 'a' } })
    view.dispatch({
      selection: EditorSelection.cursor(view.state.doc.length),
      scrollIntoView: true,
    })
    type()
    vi.advanceTimersByTime(50)
    type()
    vi.advanceTimersByTime(90)
    expect(slices).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20)
    expect(slices).toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(syntaxTree(view.state).length).toBeGreaterThanOrEqual(view.viewport.to)
  })
})
