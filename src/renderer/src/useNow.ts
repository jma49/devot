import { useEffect, useState } from 'react'
import { MINUTE_MS } from '../../core/time'

/** The time now, again every minute, for dates written relative to it. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}
