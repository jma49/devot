// The one module that hears Tauri events (a policy test keeps it so). The event modules load on
// first use, so a window's startup bundle carries none of them.
import type { Event as TauriEvent, UnlistenFn } from '@tauri-apps/api/event'

export type { TauriEvent }

/** Listeners still being made, for code that cleans up before they exist or chains work onto them. */
export interface Listening {
  /** Settles once the listeners are kept, or stopped for a cleanup that came first; rejects if they could not be made. */
  readonly ready: Promise<void>
  /** Whether the cleanup has run: work chained onto `ready` checks it before it acts. */
  readonly stopped: () => boolean
  readonly stop: () => void
}

export function keepListening(started: Promise<UnlistenFn | readonly UnlistenFn[]>): Listening {
  let stopped = false
  let kept: readonly UnlistenFn[] = []
  const ready = started.then((made) => {
    const stops = typeof made === 'function' ? [made] : made
    if (stopped) for (const stop of stops) stop()
    else kept = stops
  })
  return {
    ready,
    stopped: () => stopped,
    stop: () => {
      stopped = true
      for (const stop of kept) stop()
    },
  }
}

/** Hears an event Rust sends to every window (`emit`). */
export function listen<T>(event: string, handler: (event: TauriEvent<T>) => void): Listening {
  return keepListening(
    import('@tauri-apps/api/event').then((tauri) => tauri.listen<T>(event, handler)),
  )
}

/**
 * Hears an event Rust sent to this window with `emit_to` (the frontmost main window, say). `listen`
 * hears the events sent to any window, which would run a menu item, a deep link or an import in
 * every main window; this one hears what is sent to this window only.
 */
export function listenHere<T>(event: string, handler: (event: TauriEvent<T>) => void): Listening {
  return keepListening(
    import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) =>
      getCurrentWebviewWindow().listen<T>(event, handler),
    ),
  )
}

export interface Bridge {
  /** The Tauri event Rust sends. */
  event: string
  /** The page event the window re-sends its payload as, which the UI tests' build sends alone. */
  pageEvent: string
  /** Hears only what Rust sends to this window (`listenHere`), not what it sends to every window. */
  here?: boolean
  /** Hears that the Tauri listener could not be made. */
  failed?: () => void
}

/**
 * Calls `take` with the detail of each page event, and re-sends each Tauri event as that page
 * event, its payload the detail. The UI tests' build listens to the page event alone. Stopping
 * removes both.
 */
export function bridgeEvent(bridge: Bridge, take: (detail: unknown) => void): Listening {
  const onPage = (e: Event) => take(e instanceof CustomEvent ? e.detail : undefined)
  window.addEventListener(bridge.pageEvent, onPage)
  const resend = (e: TauriEvent<unknown>) =>
    window.dispatchEvent(new CustomEvent(bridge.pageEvent, { detail: e.payload }))
  const listening = DEVOT_UI_TEST
    ? keepListening(Promise.resolve([]))
    : (bridge.here ? listenHere : listen)(bridge.event, resend)
  if (bridge.failed) listening.ready.catch(bridge.failed)
  return {
    ready: listening.ready,
    stopped: listening.stopped,
    stop: () => {
      window.removeEventListener(bridge.pageEvent, onPage)
      listening.stop()
    },
  }
}
