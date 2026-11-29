import { useEffect, useRef, useState } from 'react'
import type { Core } from '../core-client'
import { currentLocale } from '../i18n'
import { SearchIndexNotice } from '../SearchIndexNotice'
import { REBUILD_SEARCH_INDEX, rebuildSearchIndex, type RebuildState } from '../searchIndex'
import { useStable } from '../stable'
import { bridgeEvent } from '../windowEvents'

export function useSearchIndex(core: Core | undefined, refresh: (c: Core) => Promise<unknown>) {
  const [indexState, setIndexState] = useState<RebuildState>()
  const indexRunning = useRef(false)
  // Help > Rebuild Search Index and the palette command. The notes stay usable
  // meanwhile; their reads and saves wait for the one statement. Rust refuses
  // a second rebuild while one runs, but the window does not ask.
  const rebuildIndex = useStable(async () => {
    if (!core || indexRunning.current) return
    indexRunning.current = true
    try {
      await rebuildSearchIndex(setIndexState, () => refresh(core))
    } finally {
      indexRunning.current = false
    }
  })
  useEffect(() => {
    return bridgeEvent(
      { event: 'devot://rebuild-search-index', pageEvent: REBUILD_SEARCH_INDEX, here: true },
      () => void rebuildIndex(),
    ).stop
  }, [rebuildIndex])
  useEffect(() => {
    if (indexState?.phase !== 'done') return
    const timer = setTimeout(() => setIndexState(undefined), 5000)
    return () => clearTimeout(timer)
  }, [indexState])
  const notice = indexState ? (
    <SearchIndexNotice
      state={indexState}
      locale={currentLocale()}
      onDismiss={() => setIndexState(undefined)}
    />
  ) : null
  return { rebuildIndex, notice }
}
