type Timer = ReturnType<typeof setTimeout>

/**
 * What waits for a push: a run of writes (`idleMs` after its last write, at most `everyMs` after
 * its first), a large note's pace (`pushPaceMs`, until the first wait ends), or both at once.
 */
export type PushWait =
  | { phase: 'idle' }
  | { phase: 'writes'; first: number; writes: Timer }
  | { phase: 'paced'; paced: Timer }
  | { phase: 'both'; first: number; writes: Timer; paced: Timer }

export type PushWaitEvent =
  | { type: 'write' }
  | { type: 'writesDue' }
  /** A push pass ended: what it left waiting for its pace, if anything, replaces the wait there was. */
  | { type: 'paced'; until: number | undefined }
  | { type: 'pacedDue' }
  /** Everything waiting goes now. */
  | { type: 'flush' }
  | { type: 'stop' }

export interface PushScheduleOptions {
  now: () => number
  idleMs: number
  everyMs: number
  /** A run of writes is due. */
  onWrites: () => void
  /** The first pace waiting has ended. */
  onPaced: () => void
}

export interface PushSchedule {
  /** The one transition: returns the wait the event found. */
  send(event: PushWaitEvent): PushWait
  phase(): PushWait['phase']
}

export function createPushSchedule(options: PushScheduleOptions): PushSchedule {
  const { now, idleMs, everyMs } = options
  let wait: PushWait = { phase: 'idle' }

  function send(event: PushWaitEvent): PushWait {
    const found = wait
    let writes =
      found.phase === 'writes' || found.phase === 'both'
        ? { first: found.first, timer: found.writes }
        : undefined
    let paced = found.phase === 'paced' || found.phase === 'both' ? found.paced : undefined
    switch (event.type) {
      case 'write': {
        const at = now()
        const first = writes?.first ?? at
        clearTimeout(writes?.timer)
        const timer = setTimeout(
          () => {
            send({ type: 'writesDue' })
            options.onWrites()
          },
          Math.max(0, Math.min(idleMs, first + everyMs - at)),
        )
        writes = { first, timer }
        break
      }
      case 'writesDue':
        clearTimeout(writes?.timer)
        writes = undefined
        break
      case 'paced':
        clearTimeout(paced)
        paced =
          event.until === undefined
            ? undefined
            : setTimeout(
                () => {
                  send({ type: 'pacedDue' })
                  options.onPaced()
                },
                Math.max(0, event.until - now()),
              )
        break
      case 'pacedDue':
        clearTimeout(paced)
        paced = undefined
        break
      case 'flush':
      case 'stop':
        clearTimeout(writes?.timer)
        clearTimeout(paced)
        writes = undefined
        paced = undefined
        break
    }
    wait =
      writes && paced
        ? { phase: 'both', first: writes.first, writes: writes.timer, paced }
        : writes
          ? { phase: 'writes', first: writes.first, writes: writes.timer }
          : paced
            ? { phase: 'paced', paced }
            : { phase: 'idle' }
    return found
  }

  return { send, phase: () => wait.phase }
}
