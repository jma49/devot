// A state Rust keeps and announces to every window on change (the licence, sync, updates, the
// mirror, editor settings). The window listens before it reads, so a change Rust emits once the
// read is answered always reaches it; the UI tests' build announces with the page event alone.
import { bridgeEvent } from './windowEvents'

export interface RustState {
  /** The Tauri event Rust emits with the new state. */
  event: string
  /** The page event the window, and the UI tests, hand that state on with. */
  pageEvent: string
  read: () => Promise<unknown>
  take: (value: unknown) => void
  /**
   * The state carries no revision to order it by: a read answered after an event that came once
   * it was sent may be older than that event, so the read's reply is dropped then.
   */
  unrevisioned?: boolean
  readFailed: string
  listenFailed: string
}

/** Settles once the first read is answered (or has failed); it never rejects. */
export function followRustState(state: RustState): Promise<void> {
  let heard = false
  const listening = bridgeEvent({ event: state.event, pageEvent: state.pageEvent }, (detail) => {
    heard = true
    state.take(detail)
  }).ready.then(
    () => {},
    () => console.warn(state.listenFailed),
  )
  return listening
    .then(() => {
      heard = false
      return state.read()
    })
    .then(
      (value) => {
        if (!(state.unrevisioned && heard)) state.take(value)
      },
      () => console.warn(state.readFailed),
    )
}
