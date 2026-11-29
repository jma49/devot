// When a write's push goes, against the engine's one-at-a-time queue: the idle and max waits, a
// flush and a stop around them, a write or a flush during a push, a large note's pace and a failed
// push (docs/specs/sync-and-encryption.md, Push timing). The clock is Vitest's.
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import {
  BODY,
  createClock,
  createIdGenerator,
  createNoteService,
  observeWrites,
} from '../../src/core'
import {
  createSyncEngine,
  PUSH_EVERY_MS,
  PUSH_IDLE_MS,
  type SyncStatus,
} from '../../src/core/sync/engine'
import { decodeRecord } from '../../src/core/sync/records'
import { createPushSchedule } from '../../src/core/sync/schedule'
import { pushOneByOne, type PushResult, type SyncTransport } from '../../src/core/sync/transport'
import { openSqliteAdapter, type SqliteAdapter } from '../support/sqlite-adapter'
import { tempDir } from '../support/temp-dirs'

let storage: SqliteAdapter
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  storage = openSqliteAdapter(join(tempDir('devot-sync-push-schedule-'), 'db.sqlite'))
})
afterEach(() => {
  vi.useRealTimers()
  storage.close()
})

interface Held {
  started: Promise<void>
  release(): void
}

/** A relay that takes every push, unless a test holds the next one or has it fail. */
function relay() {
  /** Each push taken, at the time it was sent. */
  const pushes: { id: string; at: number; plaintext: Uint8Array }[] = []
  const failures: number[] = []
  let pulls = 0
  let version = 0
  let hold: { start(): void; released: Promise<void> } | undefined
  let fail: string | undefined
  const transport: SyncTransport = {
    connect: async () => ({ time: Date.now(), epoch: 'e1', cursor: '', device: 'd' }),
    pull: async (since) => {
      pulls += 1
      return { records: [], next: since, more: false }
    },
    push: async (id, _base, plaintext): Promise<PushResult> => {
      const at = Date.now()
      const held = hold
      hold = undefined
      if (held) {
        held.start()
        await held.released
      }
      if (fail) {
        const code = fail
        fail = undefined
        failures.push(at)
        return { type: 'failed', code }
      }
      pushes.push({ id, at, plaintext })
      return { type: 'pushed', version: (version += 1), seq: version, tag: '' }
    },
    pushMany: (items) => pushOneByOne(transport.push, items),
    close: async () => {},
  }
  return {
    transport,
    pushes,
    failures,
    pulls: () => pulls,
    holdNext(): Held {
      let start!: () => void
      let release!: () => void
      const started = new Promise<void>((resolve) => (start = resolve))
      const released = new Promise<void>((resolve) => (release = resolve))
      hold = { start, released }
      return { started, release }
    },
    failNext(code: string) {
      fail = code
    },
  }
}

async function setup(via?: 'icloud') {
  const stub = relay()
  const clock = createClock('mac')
  const newId = createIdGenerator()
  const states: SyncStatus['state'][] = []
  const engine = createSyncEngine({
    storage,
    sync: storage,
    transport: stub.transport,
    clock,
    newId,
    random: () => 0.5,
    onStatus: (status) => states.push(status.state),
    ...(via ? { via } : {}),
  })
  const notes = createNoteService({
    storage: observeWrites(storage, () => engine.touch()),
    clock,
    newId,
    saveDelayMs: 300,
  })
  engine.start()
  await engine.idle()
  const id = await notes.create('Scheduled')
  await notes.flush()
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await engine.idle()
  expect(stub.pushes).toHaveLength(1)
  stub.pushes.length = 0
  states.length = 0
  /** Saves a body now, so the engine is touched at this instant. */
  const write = async (body: string) => {
    await notes.setBody(id, body)
    await notes.flush()
  }
  return { ...stub, engine, notes, id, states, write }
}

const bodyOf = (id: string, plaintext: Uint8Array) => {
  const record = decodeRecord(id, plaintext)
  const doc = new Y.Doc()
  if (record.kind === 'note') Y.applyUpdate(doc, record.ydoc)
  return doc.getText(BODY).toString()
}

const passes = (states: SyncStatus['state'][]) => states.filter((s) => s === 'syncing').length

it('pushes a write once 3 s pass without another', async () => {
  const s = await setup()
  const start = Date.now()
  await s.write('One line.\n')
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS - 1)
  expect(s.pushes).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  await s.engine.idle()
  expect(s.pushes.map((p) => p.at - start)).toEqual([PUSH_IDLE_MS])
  expect(bodyOf(s.id, s.pushes[0]!.plaintext)).toBe('One line.\n')
  await vi.advanceTimersByTimeAsync(PUSH_EVERY_MS)
  expect(s.pushes).toHaveLength(1)
  await s.engine.stop()
})

it('pushes 10 s after the first of a run of writes, and starts the next run after it', async () => {
  const s = await setup()
  const start = Date.now()
  for (let at = 0; at < 15_000; at += 1_000) {
    await s.write(`word ${at}\n`)
    await vi.advanceTimersByTimeAsync(1_000)
  }
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  // The first run's push at 10 s; the next run starts with the write at 10 s and ends 3 s after the last one.
  expect(s.pushes.map((p) => p.at - start)).toEqual([PUSH_EVERY_MS, 14_000 + PUSH_IDLE_MS])
  expect(bodyOf(s.id, s.pushes.at(-1)!.plaintext)).toBe('word 14000\n')
  await s.engine.stop()
})

it('runs no pass on a flush when nothing waits', async () => {
  const s = await setup()
  const pulls = s.pulls()
  await s.engine.flush()
  expect(s.pushes).toHaveLength(0)
  expect(s.pulls()).toBe(pulls)
  expect(passes(s.states)).toBe(0)
  await s.engine.stop()
})

it('pushes a waiting write at once on a flush, and not again when its timer would have gone', async () => {
  const s = await setup()
  await s.write('Flushed.\n')
  await vi.advanceTimersByTimeAsync(1_000)
  const flushedAt = Date.now()
  await s.engine.flush()
  expect(s.pushes.map((p) => p.at)).toEqual([flushedAt])
  expect(bodyOf(s.id, s.pushes[0]!.plaintext)).toBe('Flushed.\n')
  expect(s.engine.status()).toMatchObject({ state: 'idle', lastSync: flushedAt })
  await vi.advanceTimersByTimeAsync(PUSH_EVERY_MS)
  await s.engine.idle()
  expect(s.pushes).toHaveLength(1)
  expect(passes(s.states)).toBe(1)
  await s.engine.stop()
})

it('pulls on iCloud after a write’s push, but not after a flush’s', async () => {
  const s = await setup('icloud')
  let pulls = s.pulls()
  await s.write('Timer.\n')
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  expect(s.pushes).toHaveLength(1)
  expect(s.pulls()).toBe(pulls + 1)
  pulls = s.pulls()
  await s.write('Flush.\n')
  await s.engine.flush()
  expect(s.pushes).toHaveLength(2)
  expect(s.pulls()).toBe(pulls)
  await s.engine.stop()
})

it('lets a flush during a push wait for it, and run no pass of its own when nothing else waits', async () => {
  const s = await setup()
  await s.write('Held.\n')
  const held = s.holdNext()
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await held.started
  let flushed = false
  const flush = s.engine.flush().then(() => (flushed = true))
  await vi.advanceTimersByTimeAsync(0)
  expect(flushed).toBe(false)
  held.release()
  await flush
  expect(s.pushes).toHaveLength(1)
  expect(passes(s.states)).toBe(1)
  await s.engine.stop()
})

it('sends a write made during a push 3 s after that write, or at once on a flush', async () => {
  const s = await setup()
  const start = Date.now()
  await s.write('First.\n')
  const held = s.holdNext()
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await held.started
  await vi.advanceTimersByTimeAsync(1_000)
  await s.write('Second.\n')
  await vi.advanceTimersByTimeAsync(1_000)
  held.release()
  await s.engine.idle()
  expect(s.pushes).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  expect(s.pushes.map((p) => p.at - start)).toEqual([
    PUSH_IDLE_MS,
    PUSH_IDLE_MS + 1_000 + PUSH_IDLE_MS,
  ])
  expect(bodyOf(s.id, s.pushes[1]!.plaintext)).toBe('Second.\n')

  await s.write('Third.\n')
  const again = s.holdNext()
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await again.started
  await s.write('Fourth.\n')
  const flush = s.engine.flush()
  again.release()
  await flush
  const releasedAt = Date.now()
  expect(s.pushes.slice(2).map((p) => p.at)).toEqual([releasedAt, releasedAt])
  expect(s.pushes.slice(2).map((p) => bodyOf(s.id, p.plaintext))).toEqual(['Third.\n', 'Fourth.\n'])
  await vi.advanceTimersByTimeAsync(PUSH_EVERY_MS)
  await s.engine.idle()
  expect(s.pushes).toHaveLength(4)
  await s.engine.stop()
})

it('drops a waiting push on a stop, and sends the write on the next start', async () => {
  const s = await setup()
  await s.write('Before the stop.\n')
  await vi.advanceTimersByTimeAsync(1_000)
  await s.engine.stop()
  expect(s.engine.status().state).toBe('off')
  s.states.length = 0
  await vi.advanceTimersByTimeAsync(2 * PUSH_EVERY_MS)
  expect(s.pushes).toHaveLength(0)
  expect(s.states).toEqual([])
  await s.engine.flush()
  expect(s.pushes).toHaveLength(0)
  s.engine.start()
  await vi.advanceTimersByTimeAsync(0)
  await s.engine.idle()
  expect(s.pushes.map((p) => bodyOf(s.id, p.plaintext))).toEqual(['Before the stop.\n'])
  await s.engine.stop()
})

it('reconnects after a failed push and sends the write then, with no timer left to push it again', async () => {
  const s = await setup()
  const start = Date.now()
  await s.write('Failed once.\n')
  s.failNext('E_SYNC_UNAVAILABLE')
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  expect(s.failures.map((at) => at - start)).toEqual([PUSH_IDLE_MS])
  expect(s.engine.status()).toMatchObject({ state: 'offline', code: 'E_SYNC_UNAVAILABLE' })
  expect(s.pushes).toHaveLength(0)
  // The reconnect waits its least delay (1 s, at a jitter of a half).
  await vi.advanceTimersByTimeAsync(1_000)
  await s.engine.idle()
  expect(s.pushes.map((p) => p.at - start)).toEqual([PUSH_IDLE_MS + 1_000])
  expect(bodyOf(s.id, s.pushes[0]!.plaintext)).toBe('Failed once.\n')
  expect(s.engine.status()).toMatchObject({ state: 'idle', code: null })
  s.states.length = 0
  await vi.advanceTimersByTimeAsync(PUSH_EVERY_MS)
  expect(passes(s.states)).toBe(0)
  await s.engine.stop()
})

it('stamps a write made offline when its timer goes, without a push, and pushes it on a flush only once connected', async () => {
  const s = await setup()
  s.failNext('E_SYNC_UNAVAILABLE')
  await s.write('Offline.\n')
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  expect(s.engine.status().state).toBe('offline')
  s.states.length = 0
  // Within the reconnect's wait: the timer's pass is offline, so nothing is sent and nothing shows.
  await s.write('Offline, again.\n')
  await s.engine.flush()
  expect(s.pushes).toHaveLength(0)
  expect(s.states).toEqual([])
  await vi.advanceTimersByTimeAsync(1_000)
  await s.engine.idle()
  expect(s.pushes.map((p) => bodyOf(s.id, p.plaintext))).toEqual(['Offline, again.\n'])
  await s.engine.stop()
})

/** About 1.5 MB of Markdown: a note whose next push waits about 15 s after it was read (`pushPaceMs`). */
const largeBody = () => {
  let md = ''
  for (let i = 0; md.length < 1_500_000; i += 1)
    md += `## Part ${i}\n\nWords and more words ${i}.\n\n`
  return md
}

// A note this large takes a while to save and diff on a busy machine.
const LARGE_MS = 30_000

async function pacedSetup() {
  const s = await setup()
  const body = largeBody()
  await s.write(body)
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  expect(s.pushes).toHaveLength(1)
  const read = s.pushes[0]!.at
  await s.write(`${body}more`)
  await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
  await s.engine.idle()
  // The write's pass passed the note over: it waits out its pace.
  expect(s.pushes).toHaveLength(1)
  s.states.length = 0
  return { ...s, body: `${body}more`, read }
}

it(
  'pushes a paced note once its pace ends, with no write after it',
  { timeout: LARGE_MS },
  async () => {
    const s = await pacedSetup()
    await vi.advanceTimersByTimeAsync(60_000)
    await s.engine.idle()
    expect(s.pushes).toHaveLength(2)
    expect(s.pushes[1]!.at - s.read).toBeGreaterThan(PUSH_EVERY_MS)
    expect(bodyOf(s.id, s.pushes[1]!.plaintext)).toBe(s.body)
    expect(passes(s.states)).toBe(1)
    await s.engine.stop()
  },
)

it('drops a waiting pace on a stop', { timeout: LARGE_MS }, async () => {
  const s = await pacedSetup()
  await s.engine.stop()
  s.states.length = 0
  await vi.advanceTimersByTimeAsync(90_000)
  expect(s.pushes).toHaveLength(1)
  expect(s.states).toEqual([])
})

it('ends a waiting pace on Sync Now, which pushes the note', { timeout: LARGE_MS }, async () => {
  const s = await pacedSetup()
  await s.engine.syncNow()
  expect(s.pushes).toHaveLength(2)
  s.states.length = 0
  await vi.advanceTimersByTimeAsync(90_000)
  await s.engine.idle()
  expect(passes(s.states)).toBe(0)
  await s.engine.flush()
  expect(passes(s.states)).toBe(0)
  await s.engine.stop()
})

describe('the push wait, event by event', () => {
  const schedule = () => {
    const due: string[] = []
    const wait = createPushSchedule({
      now: Date.now,
      idleMs: PUSH_IDLE_MS,
      everyMs: PUSH_EVERY_MS,
      onWrites: () => due.push(`writes ${wait.phase()}`),
      onPaced: () => due.push(`paced ${wait.phase()}`),
    })
    return { wait, due }
  }

  it('waits 3 s after the last write, at most 10 s after the first, and is idle once due', async () => {
    const { wait, due } = schedule()
    expect(wait.send({ type: 'write' }).phase).toBe('idle')
    expect(wait.phase()).toBe('writes')
    await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS - 1)
    expect(due).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(due).toEqual(['writes idle'])
    const start = Date.now()
    const dueAt: number[] = []
    const run = createPushSchedule({
      now: Date.now,
      idleMs: PUSH_IDLE_MS,
      everyMs: PUSH_EVERY_MS,
      onWrites: () => dueAt.push(Date.now() - start),
      onPaced: () => {},
    })
    for (let at = 0; at < 12_000; at += 2_000) {
      run.send({ type: 'write' })
      await vi.advanceTimersByTimeAsync(2_000)
    }
    await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
    expect(dueAt).toEqual([PUSH_EVERY_MS, PUSH_EVERY_MS + PUSH_IDLE_MS])
  })

  it('waits for a pace until it ends, at once when it is over, and a pass’s answer replaces it', async () => {
    const { wait, due } = schedule()
    wait.send({ type: 'paced', until: Date.now() + 15_000 })
    expect(wait.phase()).toBe('paced')
    wait.send({ type: 'paced', until: Date.now() + 20_000 })
    await vi.advanceTimersByTimeAsync(19_999)
    expect(due).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(due).toEqual(['paced idle'])
    wait.send({ type: 'paced', until: Date.now() - 1_000 })
    await vi.advanceTimersByTimeAsync(0)
    expect(due).toEqual(['paced idle', 'paced idle'])
    wait.send({ type: 'paced', until: Date.now() + 5_000 })
    wait.send({ type: 'paced', until: undefined })
    expect(wait.phase()).toBe('idle')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(due).toHaveLength(2)
  })

  it('keeps a run of writes and a pace apart while both wait', async () => {
    const { wait, due } = schedule()
    wait.send({ type: 'paced', until: Date.now() + 15_000 })
    wait.send({ type: 'write' })
    expect(wait.phase()).toBe('both')
    await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
    expect(due).toEqual(['writes paced'])
    wait.send({ type: 'write' })
    wait.send({ type: 'paced', until: undefined })
    expect(wait.phase()).toBe('writes')
    wait.send({ type: 'paced', until: Date.now() + 1_000 })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(due).toEqual(['writes paced', 'paced writes'])
    await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS)
    expect(due).toEqual(['writes paced', 'paced writes', 'writes idle'])
  })

  it.each(['flush', 'stop'] as const)(
    'ends every wait on a %s, and says what it found',
    async (type) => {
      const { wait, due } = schedule()
      expect(wait.send({ type }).phase).toBe('idle')
      wait.send({ type: 'write' })
      wait.send({ type: 'paced', until: Date.now() + 15_000 })
      expect(wait.send({ type }).phase).toBe('both')
      expect(wait.phase()).toBe('idle')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(due).toEqual([])
      wait.send({ type: 'write' })
      expect(wait.send({ type }).phase).toBe('writes')
      wait.send({ type: 'paced', until: Date.now() + 15_000 })
      expect(wait.send({ type }).phase).toBe('paced')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(due).toEqual([])
    },
  )
})
