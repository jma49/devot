import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMirrorRunner, type MirrorHost } from '../../src/core'
import { folderHost } from '../support/mirror-host'
import { tempSqliteAdapter } from '../support/sqlite-adapter'
import { tempDir } from '../support/temp-dirs'

// When the mirror runner starts a pass, what a running pass folds in, and what a stop or a failure
// leaves: real SQLite and a real folder, the clock faked, and each folder open logged.

const DELAY = 1000
const MAX_WAIT = 5000
const RETRY = 30_000

function rig() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const sqlite = tempSqliteAdapter('devot-mirror-runner-db-')
  const folder = folderHost(sqlite, tempDir('devot-mirror-runner-out-'))
  /** `open <known generation>` for each pass, then `full` when it checks every file. */
  const log: string[] = []
  const gates: (() => void)[] = []
  const failures: string[] = []
  let holding = false
  const host: MirrorHost = {
    async open(known) {
      log.push(`open ${known}`)
      if (holding) await new Promise<void>((resolve) => gates.push(resolve))
      const code = failures.shift()
      if (code !== undefined) throw new Error(code)
      return folder.open(known)
    },
    bodies: (ids) => folder.bodies(ids),
    files: (ids) => folder.files(ids),
    hashes: (ids) => folder.hashes(ids),
    check(generation, paths) {
      if (paths === null) log.push('full')
      return folder.check(generation, paths)
    },
    apply: (generation, ops) => folder.apply(generation, ops),
  }
  const errors: string[] = []
  const runner = createMirrorRunner({
    storage: sqlite,
    host,
    untitled: 'Untitled',
    delayMs: DELAY,
    maxWaitMs: MAX_WAIT,
    retryMs: RETRY,
    yieldNow: () => Promise.resolve(),
    onError: (code) => errors.push(code),
  })
  onTestFinished(async () => {
    holding = false
    gates.splice(0).forEach((open) => open())
    await runner.stop()
  })
  return {
    runner,
    log,
    errors,
    failures,
    hold(on: boolean) {
      holding = on
    },
    release() {
      gates.shift()?.()
    },
    tick: (ms = 0) => vi.advanceTimersByTimeAsync(ms),
    /** The mirror on, its first full pass run, and the log cleared. */
    async on() {
      runner.reconcile()
      await vi.advanceTimersByTimeAsync(0)
      expect(log).toEqual(['open null', 'full'])
      log.length = 0
    },
  }
}

describe('a pass waits for writes to pause', () => {
  it('runs a second after the last write', async () => {
    const r = rig()
    await r.on()
    r.runner.touch()
    await r.tick(600)
    r.runner.touch()
    await r.tick(999)
    expect(r.log).toEqual([])
    await r.tick(1)
    expect(r.log).toEqual(['open 1'])
  })

  it('runs no later than five seconds after the first write it waits for', async () => {
    const r = rig()
    await r.on()
    for (let at = 0; at <= 4500; at += 900) {
      r.runner.touch()
      await r.tick(at === 4500 ? 499 : 900)
    }
    expect(r.log).toEqual([])
    await r.tick(1)
    expect(r.log).toEqual(['open 1'])
  })

  it('does nothing before the mirror is on', async () => {
    const r = rig()
    r.runner.touch()
    r.runner.rescan()
    r.runner.wake()
    await r.tick(60_000)
    expect(r.log).toEqual([])
  })

  it('a look for outside edits runs at once, but never moves a write that waits', async () => {
    const r = rig()
    await r.on()
    r.runner.rescan()
    await r.tick(0)
    expect(r.log).toEqual(['open 1'])
    r.log.length = 0
    r.runner.touch()
    await r.tick(500)
    r.runner.rescan()
    await r.tick(499)
    expect(r.log).toEqual([])
    await r.tick(1)
    expect(r.log).toEqual(['open 1'])
  })

  it('a reconcile runs a full pass at once, even with a write waiting', async () => {
    const r = rig()
    await r.on()
    r.runner.touch()
    await r.tick(500)
    r.runner.reconcile()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'full'])
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1', 'full'])
  })
})

describe('a pass that runs', () => {
  it('folds the writes that come meanwhile into one pass right after it', async () => {
    const r = rig()
    await r.on()
    r.hold(true)
    r.runner.touch()
    await r.tick(DELAY)
    expect(r.log).toEqual(['open 1'])
    for (let i = 0; i < 3; i += 1) {
      r.runner.touch()
      r.runner.rescan()
      await r.tick(MAX_WAIT)
    }
    expect(r.log).toEqual(['open 1'])
    r.hold(false)
    r.release()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open 1'])
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1', 'open 1'])
  })

  it('a reconcile meanwhile runs a full pass right after it', async () => {
    const r = rig()
    await r.on()
    r.hold(true)
    r.runner.touch()
    await r.tick(DELAY)
    r.runner.reconcile()
    r.hold(false)
    r.release()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open 1', 'full'])
  })

  it('a reconcile meanwhile for the generation the full pass opens is that pass', async () => {
    const r = rig()
    r.hold(true)
    r.runner.reconcile()
    await r.tick(0)
    // Nothing has been reconciled yet, so this one waits on the running pass.
    r.runner.reconcile(1)
    r.release()
    await r.tick(60_000)
    expect(r.log).toEqual(['open null', 'full'])
    // That generation's full pass ran: asking for it again runs nothing.
    r.runner.reconcile(1)
    await r.tick(60_000)
    expect(r.log).toEqual(['open null', 'full'])
  })
})

describe('a stop', () => {
  it('during a pass: it ends, what waited is dropped, and only a reconcile starts the mirror again', async () => {
    const r = rig()
    await r.on()
    r.hold(true)
    r.runner.touch()
    await r.tick(DELAY)
    r.runner.touch()
    const stopped = r.runner.stop()
    r.hold(false)
    r.release()
    await r.tick(0)
    await stopped
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1'])
    expect(r.errors).toEqual([])
    r.runner.touch()
    r.runner.rescan()
    r.runner.wake()
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1'])
    // The stopped pass forgot what it knew of the folder.
    r.runner.reconcile()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
  })

  it('then a reconcile before the stopped pass ends: a full pass follows it', async () => {
    const r = rig()
    await r.on()
    r.hold(true)
    r.runner.touch()
    await r.tick(DELAY)
    void r.runner.stop()
    r.runner.reconcile()
    r.hold(false)
    r.release()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
  })

  it('while a write waits: the pass never comes', async () => {
    const r = rig()
    await r.on()
    r.runner.touch()
    await r.tick(500)
    await r.runner.stop()
    await r.tick(60_000)
    expect(r.log).toEqual([])
  })
})

describe('a pass that fails', () => {
  it('reports its code, forgets the folder, and waits for the next write', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FAILED')
    r.runner.touch()
    await r.tick(DELAY)
    expect(r.errors).toEqual(['E_MIRROR_FAILED'])
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1'])
    r.runner.touch()
    await r.tick(DELAY)
    expect(r.log).toEqual(['open 1', 'open null'])
    expect(r.errors).toEqual(['E_MIRROR_FAILED'])
  })

  it('the mirror turned off: writes start nothing until a reconcile', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_OFF')
    r.runner.touch()
    await r.tick(DELAY)
    expect(r.errors).toEqual(['E_MIRROR_OFF'])
    r.runner.touch()
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1'])
    r.runner.reconcile()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
  })

  it('a pause: writes wait, a full pass tries again after the retry time', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FOLDER_MISSING')
    r.runner.touch()
    await r.tick(DELAY)
    expect(r.errors).toEqual(['E_MIRROR_FOLDER_MISSING'])
    r.runner.touch()
    r.runner.rescan()
    await r.tick(RETRY - 1)
    expect(r.log).toEqual(['open 1'])
    await r.tick(1)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
    r.runner.touch()
    await r.tick(DELAY)
    expect(r.log).toEqual(['open 1', 'open null', 'full', 'open 1'])
  })

  it('a pause: a wake tries again at once', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FOLDER_MISSING')
    r.runner.touch()
    await r.tick(DELAY)
    r.runner.wake()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
    await r.tick(RETRY)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
  })

  it('a pause: a reconcile ends it with a full pass at once', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FOLDER_MISSING')
    r.runner.touch()
    await r.tick(DELAY)
    r.runner.reconcile()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
    await r.tick(RETRY)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
  })

  it('a pause: writes during the retry, before it opens the folder, are not followed', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FOLDER_MISSING')
    r.runner.touch()
    await r.tick(DELAY)
    r.hold(true)
    await r.tick(RETRY)
    expect(r.log).toEqual(['open 1', 'open null'])
    r.runner.touch()
    r.hold(false)
    r.release()
    await r.tick(60_000)
    expect(r.log).toEqual(['open 1', 'open null', 'full'])
  })

  it('a pause, then a retry that fails another way: it keeps retrying', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FOLDER_MISSING', 'E_MIRROR_FAILED')
    r.runner.touch()
    await r.tick(DELAY)
    await r.tick(RETRY)
    expect(r.errors).toEqual(['E_MIRROR_FOLDER_MISSING', 'E_MIRROR_FAILED'])
    expect(r.log).toEqual(['open 1', 'open null'])
    // Still paused: writes and looks wait for the folder.
    r.runner.touch()
    r.runner.rescan()
    await r.tick(RETRY - 1)
    expect(r.log).toEqual(['open 1', 'open null'])
    await r.tick(1)
    expect(r.log).toEqual(['open 1', 'open null', 'open null', 'full'])
  })

  it('a wake retries at once after a retry that failed another way', async () => {
    const r = rig()
    await r.on()
    r.failures.push('E_MIRROR_FOLDER_MISSING', 'E_MIRROR_FAILED')
    r.runner.touch()
    await r.tick(DELAY)
    await r.tick(RETRY)
    r.runner.wake()
    await r.tick(0)
    expect(r.log).toEqual(['open 1', 'open null', 'open null', 'full'])
  })
})
