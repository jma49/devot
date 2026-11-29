// A held quit can be called off after some windows have already answered and stopped what they had
// running (the Markdown mirror, an import): Rust tells every window which quit, and each starts its
// own again.
import { quitRound } from './saveGuards'
import { listen, type Listening } from './windowEvents'

export const EXIT_CANCELLED_EVENT = 'devot://exit-cancelled'

/** Hears called-off quits; its `ready` never rejects. */
export function listenExitCancelled(restart: (round: number) => void): Listening {
  const listening = listen<unknown>(EXIT_CANCELLED_EVENT, ({ payload }) => {
    const round = quitRound(payload)
    if (round === undefined) console.warn('W_EXIT_ROUND_MISSING')
    else restart(round)
  })
  return {
    ...listening,
    ready: listening.ready.catch(() => console.warn('W_EXIT_CANCELLED_LISTEN_FAILED')),
  }
}
