/** What the next pass is asked for; `full.asked` is the generation a reconcile named, `since` when the first write it waits for came. */
export interface MirrorDue {
  full: { asked: number | null } | null
  writes: boolean
  since: number | undefined
  scan: boolean
}

export type MirrorPassKind = 'full' | 'writes' | 'scan'

/**
 * The mirror runner's lifecycle. `waiting` and a `paused` that is `retrying` have a timer armed. A
 * `running` pass ends `then`: on, paused without a retry (it failed before it reached the folder),
 * paused with a retry, or off; `cancelled` ends it after its current step.
 */
export type MirrorLifecycle =
  | { phase: 'off' }
  | { phase: 'idle' }
  | { phase: 'waiting'; due: MirrorDue }
  | { phase: 'paused'; retrying: boolean }
  | {
      phase: 'running'
      due: MirrorDue
      then: 'on' | 'paused' | 'retry' | 'off'
      cancelled: boolean
    }

export type MirrorEvent =
  | { kind: 'touch'; at: number }
  | { kind: 'reconcile'; known: number | undefined; reconciled: number | null }
  | { kind: 'wake' }
  | { kind: 'rescan' }
  | { kind: 'stop' }
  /** The armed timer went off. */
  | { kind: 'fire' }
  /** The running pass reached the folder. */
  | { kind: 'opened' }
  /** The running pass is a full pass for this generation. */
  | { kind: 'reconciling'; generation: number }
  | { kind: 'passed' }
  | { kind: 'folderOff' }
  | { kind: 'folderPaused' }
  /** The running pass settled, after `passed` or a failure. */
  | { kind: 'ended' }

export interface MirrorTiming {
  delayMs: number
  maxWaitMs: number
  retryMs: number
}

/** `arm`: (re)start the timer with this delay; `start`: begin a pass of this kind. */
export interface MirrorStep {
  lifecycle: MirrorLifecycle
  arm?: number
  start?: MirrorPassKind
}

const NOTHING_DUE: MirrorDue = { full: null, writes: false, since: undefined, scan: false }

const anyDue = (due: MirrorDue) => due.full !== null || due.writes || due.scan

type Following = Extract<MirrorLifecycle, { phase: 'idle' | 'waiting' | 'running' }>

/** Whether a write or a look asked for now is followed: the mirror is on and not paused. */
export function takesWrites(lifecycle: MirrorLifecycle): lifecycle is Following {
  return (
    lifecycle.phase === 'idle' ||
    lifecycle.phase === 'waiting' ||
    (lifecycle.phase === 'running' && lifecycle.then === 'on')
  )
}

export function timerArmed(lifecycle: MirrorLifecycle): boolean {
  return lifecycle.phase === 'waiting' || (lifecycle.phase === 'paused' && lifecycle.retrying)
}

const running = (then: 'on' | 'paused'): MirrorLifecycle => ({
  phase: 'running',
  due: NOTHING_DUE,
  then,
  cancelled: false,
})

export function nextMirrorLifecycle(
  lifecycle: MirrorLifecycle,
  event: MirrorEvent,
  timing: MirrorTiming,
): MirrorStep {
  const same = { lifecycle }
  switch (event.kind) {
    case 'touch': {
      if (!takesWrites(lifecycle)) return same
      const was = lifecycle.phase === 'idle' ? NOTHING_DUE : lifecycle.due
      const since = was.since ?? event.at
      const due = { ...was, writes: true, since }
      if (lifecycle.phase === 'running') return { lifecycle: { ...lifecycle, due } }
      return {
        lifecycle: { phase: 'waiting', due },
        arm: Math.max(0, Math.min(timing.delayMs, since + timing.maxWaitMs - event.at)),
      }
    }
    case 'reconcile': {
      const again = event.known !== undefined && event.known === event.reconciled
      if (again && takesWrites(lifecycle)) return same
      const full = { asked: event.known ?? null }
      if (lifecycle.phase === 'running') {
        return { lifecycle: { ...lifecycle, due: { ...lifecycle.due, full }, then: 'on' } }
      }
      const was = lifecycle.phase === 'waiting' ? lifecycle.due : NOTHING_DUE
      return { lifecycle: { phase: 'waiting', due: { ...was, full } }, arm: 0 }
    }
    case 'wake':
      return lifecycle.phase === 'paused' && lifecycle.retrying ? { lifecycle, arm: 0 } : same
    case 'rescan':
      if (!takesWrites(lifecycle)) return same
      if (lifecycle.phase === 'idle') {
        return { lifecycle: { phase: 'waiting', due: { ...NOTHING_DUE, scan: true } }, arm: 0 }
      }
      return { lifecycle: { ...lifecycle, due: { ...lifecycle.due, scan: true } } }
    case 'stop':
      return {
        lifecycle:
          lifecycle.phase === 'running'
            ? { ...lifecycle, due: NOTHING_DUE, then: 'off', cancelled: true }
            : { phase: 'off' },
      }
    case 'fire': {
      if (lifecycle.phase === 'paused' && lifecycle.retrying) {
        return { lifecycle: running('paused'), start: 'full' }
      }
      if (lifecycle.phase !== 'waiting') return same
      const { due } = lifecycle
      if (!anyDue(due)) return { lifecycle: { phase: 'idle' } }
      return {
        lifecycle: running('on'),
        start: due.full ? 'full' : due.writes ? 'writes' : 'scan',
      }
    }
    case 'opened':
    case 'passed':
      return lifecycle.phase === 'running' && lifecycle.then === 'paused'
        ? { lifecycle: { ...lifecycle, then: 'on' } }
        : same
    case 'reconciling':
      return lifecycle.phase === 'running' && lifecycle.due.full?.asked === event.generation
        ? { lifecycle: { ...lifecycle, due: { ...lifecycle.due, full: null } } }
        : same
    case 'folderOff':
      return lifecycle.phase === 'running' ? { lifecycle: { ...lifecycle, then: 'off' } } : same
    case 'folderPaused':
      return lifecycle.phase === 'running' && lifecycle.then !== 'off'
        ? { lifecycle: { ...lifecycle, then: 'retry' } }
        : same
    case 'ended':
      if (lifecycle.phase !== 'running') return same
      switch (lifecycle.then) {
        case 'off':
          return { lifecycle: { phase: 'off' } }
        case 'paused':
          return { lifecycle: { phase: 'paused', retrying: false } }
        case 'retry':
          return { lifecycle: { phase: 'paused', retrying: true }, arm: timing.retryMs }
        case 'on':
          return anyDue(lifecycle.due)
            ? { lifecycle: { phase: 'waiting', due: lifecycle.due }, arm: 0 }
            : { lifecycle: { phase: 'idle' } }
      }
  }
}
