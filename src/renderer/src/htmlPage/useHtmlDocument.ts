import { useCallback, useSyncExternalStore } from 'react'
import { isHtmlDocument } from '../../../core/htmlDocument'
import type { TextStore } from '../textStore'

/** Rechecked once typing pauses, so a keystroke never reads the whole text for it. */
export const KIND_CHECK_MS = 300

/** Whether the open note is an HTML document: read on each render (a note opening) and once typing pauses. */
export function useHtmlDocument(text: TextStore): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const unsubscribe = text.subscribe(() => {
        clearTimeout(timer)
        timer = setTimeout(changed, KIND_CHECK_MS)
      })
      return () => {
        clearTimeout(timer)
        unsubscribe()
      }
    },
    [text],
  )
  return useSyncExternalStore(subscribe, () => isHtmlDocument(text.get()))
}
