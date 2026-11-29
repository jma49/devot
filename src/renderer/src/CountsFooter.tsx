import { useSyncExternalStore } from 'react'
import type { EditorCounts } from './editor/counts'
import type { VimEditingMode } from './editor/vim'
import { formatNumber } from './format'
import { currentLocale, format, t } from './i18n'
import { createStore } from './store'

/** `12 of 340` for a selection, `340` for the note. */
export function countText(whole: number, selected: number | undefined, locale: string): string {
  const total = formatNumber(whole, locale)
  if (selected === undefined) return total
  return format(t('counts.of'), { part: formatNumber(selected, locale), total })
}

/** `340 / 1,500` toward the note's word goal; a selection shows its own part instead. */
export function wordsText(counts: EditorCounts, locale: string): string {
  const { selection, goal } = counts
  if (selection || goal === undefined) return countText(counts.words, selection?.words, locale)
  return format(t('counts.towardGoal'), {
    count: formatNumber(counts.words, locale),
    goal: formatNumber(goal, locale),
  })
}

export function CountsFooter(props: { counts: EditorCounts | null; vimMode?: VimEditingMode }) {
  const { counts, vimMode } = props
  const mode = vimMode ? (
    <span className="vim-mode">
      {t(
        vimMode === 'insert'
          ? 'counts.vimInsert'
          : vimMode === 'visual'
            ? 'counts.vimVisual'
            : 'counts.vimNormal',
      )}
    </span>
  ) : null
  if (!counts) return <p className="editor-counts">{mode}</p>
  const locale = currentLocale()
  const { selection } = counts
  return (
    <p className="editor-counts">
      {mode}
      <span
        title={
          counts.goal === undefined
            ? undefined
            : format(t('counts.goalTitle'), { goal: formatNumber(counts.goal, locale) })
        }
      >
        {t('counts.words')} {wordsText(counts, locale)}
      </span>
      <span>
        {t('counts.characters')} {countText(counts.characters, selection?.characters, locale)}
      </span>
    </p>
  )
}

export interface CountsStore {
  getVimMode(): VimEditingMode
  setVimMode(mode: VimEditingMode): void
  get(): EditorCounts | null
  set(counts: EditorCounts): void
  subscribe(listener: () => void): () => void
}

/** Holds the counts outside React state, so a new count renders the footer and not the window. */
export function countsStore(): CountsStore {
  const counts = createStore<EditorCounts | null>(null)
  const vimMode = createStore<VimEditingMode>(null)
  return {
    getVimMode: vimMode.get,
    setVimMode: vimMode.set,
    get: counts.get,
    set: counts.set,
    subscribe(listener) {
      const stopCounts = counts.subscribe(listener)
      const stopVimMode = vimMode.subscribe(listener)
      return () => {
        stopCounts()
        stopVimMode()
      }
    },
  }
}

export function LiveCountsFooter(props: { store: CountsStore }) {
  const counts = useSyncExternalStore(props.store.subscribe, props.store.get)
  const vimMode = useSyncExternalStore(props.store.subscribe, props.store.getVimMode)
  return <CountsFooter counts={counts} vimMode={vimMode} />
}
