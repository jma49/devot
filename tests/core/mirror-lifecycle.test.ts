import { describe, expect, it } from 'vitest'
import {
  nextMirrorLifecycle,
  takesWrites,
  timerArmed,
  type MirrorDue,
  type MirrorEvent,
  type MirrorLifecycle,
} from '../../src/core/mirrorLifecycle'

const timing = { delayMs: 1000, maxWaitMs: 5000, retryMs: 30_000 }
const next = (lifecycle: MirrorLifecycle, event: MirrorEvent) =>
  nextMirrorLifecycle(lifecycle, event, timing)

const none: MirrorDue = { full: null, writes: false, since: undefined, scan: false }
const OFF: MirrorLifecycle = { phase: 'off' }
const IDLE: MirrorLifecycle = { phase: 'idle' }
const RETRYING: MirrorLifecycle = { phase: 'paused', retrying: true }
const STUCK: MirrorLifecycle = { phase: 'paused', retrying: false }
const waiting = (due: Partial<MirrorDue>): MirrorLifecycle => ({
  phase: 'waiting',
  due: { ...none, ...due },
})
const running = (
  more: Partial<Extract<MirrorLifecycle, { phase: 'running' }>> = {},
): MirrorLifecycle => ({ phase: 'running', due: none, then: 'on', cancelled: false, ...more })

describe('the mirror lifecycle, event by event', () => {
  it('a write waits a second after the last one, five after the first at most', () => {
    expect(next(IDLE, { kind: 'touch', at: 100 })).toEqual({
      lifecycle: waiting({ writes: true, since: 100 }),
      arm: 1000,
    })
    expect(next(waiting({ writes: true, since: 100 }), { kind: 'touch', at: 4600 })).toEqual({
      lifecycle: waiting({ writes: true, since: 100 }),
      arm: 500,
    })
    expect(next(waiting({ full: { asked: null } }), { kind: 'touch', at: 7 }).arm).toBe(1000)
    expect(next(running(), { kind: 'touch', at: 7 })).toEqual({
      lifecycle: running({ due: { ...none, writes: true, since: 7 } }),
    })
    for (const lifecycle of [
      OFF,
      RETRYING,
      STUCK,
      running({ then: 'paused' }),
      running({ then: 'off' }),
    ]) {
      expect(takesWrites(lifecycle)).toBe(false)
      expect(next(lifecycle, { kind: 'touch', at: 7 })).toEqual({ lifecycle })
      expect(next(lifecycle, { kind: 'rescan' })).toEqual({ lifecycle })
    }
  })

  it('a reconcile runs at once, ends a pause, and outlives a stopped pass', () => {
    const asked = { kind: 'reconcile', known: 4, reconciled: null } as const
    for (const lifecycle of [OFF, IDLE, RETRYING, STUCK]) {
      expect(next(lifecycle, asked)).toEqual({
        lifecycle: waiting({ full: { asked: 4 } }),
        arm: 0,
      })
    }
    expect(next(waiting({ writes: true, since: 3 }), asked)).toEqual({
      lifecycle: waiting({ full: { asked: 4 }, writes: true, since: 3 }),
      arm: 0,
    })
    expect(next(running({ then: 'off', cancelled: true }), asked)).toEqual({
      lifecycle: running({ due: { ...none, full: { asked: 4 } }, cancelled: true }),
    })
    expect(
      next(running({ then: 'paused' }), { kind: 'reconcile', known: undefined, reconciled: null }),
    ).toEqual({ lifecycle: running({ due: { ...none, full: { asked: null } } }) })
  })

  it('a reconcile for the generation reconciled already runs nothing, unless the mirror is off or paused', () => {
    const again = { kind: 'reconcile', known: 4, reconciled: 4 } as const
    for (const lifecycle of [IDLE, waiting({ scan: true }), running()]) {
      expect(next(lifecycle, again)).toEqual({ lifecycle })
    }
    expect(next(OFF, again).arm).toBe(0)
    expect(next(RETRYING, again).arm).toBe(0)
    expect(next(running({ then: 'paused' }), again).lifecycle).toMatchObject({ then: 'on' })
  })

  it('a look for outside edits starts a pass only when nothing waits', () => {
    expect(next(IDLE, { kind: 'rescan' })).toEqual({ lifecycle: waiting({ scan: true }), arm: 0 })
    expect(next(waiting({ writes: true, since: 1 }), { kind: 'rescan' })).toEqual({
      lifecycle: waiting({ writes: true, since: 1, scan: true }),
    })
    expect(next(running(), { kind: 'rescan' })).toEqual({
      lifecycle: running({ due: { ...none, scan: true } }),
    })
  })

  it('a wake retries a pause at once, and nothing else', () => {
    expect(next(RETRYING, { kind: 'wake' })).toEqual({ lifecycle: RETRYING, arm: 0 })
    for (const lifecycle of [OFF, IDLE, STUCK, waiting({ writes: true }), running()]) {
      expect(next(lifecycle, { kind: 'wake' })).toEqual({ lifecycle })
    }
  })

  it('a stop turns the mirror off, or cancels the running pass and drops what it waited for', () => {
    for (const lifecycle of [IDLE, RETRYING, STUCK, waiting({ writes: true })]) {
      expect(next(lifecycle, { kind: 'stop' })).toEqual({ lifecycle: OFF })
    }
    expect(next(running({ due: { ...none, writes: true, since: 1 } }), { kind: 'stop' })).toEqual({
      lifecycle: running({ then: 'off', cancelled: true }),
    })
  })

  it('the timer starts the pass asked for: full before writes before a look', () => {
    const fire = { kind: 'fire' } as const
    expect(next(waiting({ full: { asked: null }, writes: true, scan: true }), fire)).toEqual({
      lifecycle: running(),
      start: 'full',
    })
    expect(next(waiting({ writes: true, scan: true }), fire).start).toBe('writes')
    expect(next(waiting({ scan: true }), fire).start).toBe('scan')
    expect(next(RETRYING, fire)).toEqual({ lifecycle: running({ then: 'paused' }), start: 'full' })
    expect(next(waiting({}), fire)).toEqual({ lifecycle: IDLE })
    for (const lifecycle of [OFF, IDLE, STUCK, running()]) {
      expect(next(lifecycle, fire)).toEqual({ lifecycle })
    }
  })

  it('a retry that reaches the folder ends the pause', () => {
    for (const kind of ['opened', 'passed'] as const) {
      expect(next(running({ then: 'paused' }), { kind })).toEqual({ lifecycle: running() })
      expect(next(running({ then: 'off' }), { kind })).toEqual({
        lifecycle: running({ then: 'off' }),
      })
    }
  })

  it('a full pass for the generation a reconcile named meanwhile is that reconcile', () => {
    const due = { ...none, full: { asked: 4 }, writes: true }
    expect(next(running({ due }), { kind: 'reconciling', generation: 4 })).toEqual({
      lifecycle: running({ due: { ...due, full: null } }),
    })
    expect(next(running({ due }), { kind: 'reconciling', generation: 5 })).toEqual({
      lifecycle: running({ due }),
    })
    const unnamed = { ...none, full: { asked: null } }
    expect(next(running({ due: unnamed }), { kind: 'reconciling', generation: 4 })).toEqual({
      lifecycle: running({ due: unnamed }),
    })
  })

  it('a pass that ends leaves the state its failure or a stop asked for', () => {
    const ended = { kind: 'ended' } as const
    expect(next(running({ then: 'off' }), ended)).toEqual({ lifecycle: OFF })
    expect(next(running({ then: 'paused' }), ended)).toEqual({ lifecycle: STUCK })
    expect(next(running({ then: 'retry' }), ended)).toEqual({ lifecycle: RETRYING, arm: 30_000 })
    expect(next(running(), ended)).toEqual({ lifecycle: IDLE })
    const due = { ...none, writes: true, since: 9 }
    expect(next(running({ due }), ended)).toEqual({ lifecycle: { phase: 'waiting', due }, arm: 0 })
    expect(next(running({ due: { ...none, since: 9 } }), ended)).toEqual({ lifecycle: IDLE })
    expect(next(running(), { kind: 'folderOff' })).toEqual({ lifecycle: running({ then: 'off' }) })
    expect(next(running(), { kind: 'folderPaused' })).toEqual({
      lifecycle: running({ then: 'retry' }),
    })
    expect(next(running({ then: 'off' }), { kind: 'folderPaused' })).toEqual({
      lifecycle: running({ then: 'off' }),
    })
  })

  it('a timer is armed only while a pass waits or a pause retries', () => {
    expect([OFF, IDLE, RETRYING, STUCK, waiting({}), running()].map(timerArmed)).toEqual([
      false,
      false,
      true,
      false,
      true,
      false,
    ])
  })
})
