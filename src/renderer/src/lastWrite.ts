// When this window last saved a note: the sidebar's footer shows it. A
// module-level store, so a save re-renders only the footer, not the sidebar
// or the window around it.
import { createStore } from './store'

const written = createStore<number | null>(null)

export function markWrite(time: number): void {
  const at = written.get()
  if (at !== null && time <= at) return
  written.set(time)
}

export const lastWrite = written.get

export function useLastWrite(): number | null {
  return written.use()
}

export function clockTime(time: number): string {
  const d = new Date(time)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}
