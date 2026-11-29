import { useEffect, type RefObject } from 'react'
import { useStable } from './stable'

/** Calls `onOutside` for a mouse press on `document` that lands outside `box`; `capture` hears it even when the target stops it. */
export function useOutsidePress(
  box: RefObject<HTMLElement | null>,
  onOutside: () => void,
  { capture = false, enabled = true }: { capture?: boolean; enabled?: boolean } = {},
) {
  const outside = useStable(onOutside)
  useEffect(() => {
    if (!enabled) return
    const away = (e: MouseEvent) => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return
      outside()
    }
    document.addEventListener('mousedown', away, capture)
    return () => document.removeEventListener('mousedown', away, capture)
  }, [box, capture, enabled, outside])
}
