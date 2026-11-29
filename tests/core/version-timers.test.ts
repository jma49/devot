import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import {
  BODY,
  createClock,
  createIdGenerator,
  createNoteService,
  REVISION_EVERY_MS,
  REVISION_PAUSE_MS,
  type NoteService,
} from '../../src/core'
import { tempSqliteAdapter, type SqliteAdapter } from '../support/sqlite-adapter'

let time = Date.UTC(2026, 9, 10, 12)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  time = Date.UTC(2026, 9, 10, 12)
})
afterEach(() => {
  vi.useRealTimers()
})

async function advance(ms: number) {
  const step = 1000
  for (let left = ms; left > 0; left -= step) {
    time += Math.min(step, left)
    await vi.advanceTimersByTimeAsync(Math.min(step, left))
  }
}

function service() {
  const storage = tempSqliteAdapter('devot-version-timers-')
  const notes = createNoteService({
    storage,
    clock: createClock('mac1'),
    newId: createIdGenerator(),
    now: () => time,
    saveDelayMs: 300,
  })
  return { storage, notes }
}

async function editorFor(notes: NoteService, id: string) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, (await notes.open(id)).state, 'remote')
  const pending: Promise<void>[] = []
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') pending.push(notes.applyUpdate(id, update))
  })
  const text = doc.getText(BODY)
  return async (next: string) => {
    doc.transact(() => {
      text.delete(0, text.length)
      text.insert(0, next)
    })
    await Promise.all(pending)
  }
}

/** Body versions, oldest first, as their time and text. */
async function versions(storage: SqliteAdapter, id: string) {
  const listed = (await storage.listRevisions(id)).filter((r) => r.kind === 'body').reverse()
  const out: { at: number; text: string }[] = []
  for (const r of listed) {
    const doc = new Y.Doc()
    Y.applyUpdate(doc, (await storage.getRevision(r.id))!.ydoc!)
    out.push({ at: r.at, text: doc.getText(BODY).toString() })
  }
  return out
}

describe('when a version is taken', () => {
  it('takes one a pause after the last edit, with the text as it was then', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('one')
    await advance(30_000)
    await type('one two')
    const lastEdit = time
    await advance(REVISION_PAUSE_MS - 1000)
    expect(await versions(storage, id)).toEqual([])
    await advance(1000)
    expect(await versions(storage, id)).toEqual([
      { at: lastEdit + REVISION_PAUSE_MS, text: 'one two' },
    ])
    await advance(REVISION_EVERY_MS)
    expect(await versions(storage, id)).toHaveLength(1)
  })

  it('takes one at the longest wait from the first edit while edits never pause', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    const start = time
    const typed: { at: number; text: string }[] = []
    for (let i = 0; i < 25; i += 1) {
      typed.push({ at: time, text: `draft ${i}` })
      await type(`draft ${i}`)
      await advance(30_000)
    }
    // An edit at the very moment the wait ends comes after it.
    const textAt = (at: number) => typed.filter((t) => t.at < at).at(-1)!.text
    expect(await versions(storage, id)).toEqual([
      { at: start + REVISION_EVERY_MS, text: textAt(start + REVISION_EVERY_MS) },
    ])
  })

  it('starts the longest wait again from the first edit after a version', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('first')
    await advance(REVISION_PAUSE_MS)
    expect(await versions(storage, id)).toHaveLength(1)

    await advance(5 * 60_000)
    const restart = time
    for (let i = 0; i < 25; i += 1) {
      await type(`second ${i}`)
      await advance(30_000)
    }
    const taken = (await versions(storage, id)).map((v) => v.at)
    expect(taken).toEqual([taken[0], restart + REVISION_EVERY_MS])
  })

  it('takes none when the text is back as the last version holds it', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('same')
    await advance(REVISION_PAUSE_MS)
    await type('other')
    await type('same')
    await advance(REVISION_PAUSE_MS)
    expect((await versions(storage, id)).map((v) => v.text)).toEqual(['same'])
  })
})

describe('teardown', () => {
  it('release saves pending edits, takes no version and cancels both waits', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('released')
    await notes.release(id)
    expect((await storage.getNote(id))!.bodyMd).toBe('released')
    await advance(REVISION_EVERY_MS + REVISION_PAUSE_MS)
    expect(await versions(storage, id)).toEqual([])
  })

  it('a quitting flush takes pending versions at once and cancels their waits', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('at quit')
    const quitAt = time
    await notes.flush({ versions: true })
    expect(await versions(storage, id)).toEqual([{ at: quitAt, text: 'at quit' }])
    await advance(REVISION_EVERY_MS + REVISION_PAUSE_MS)
    expect(await versions(storage, id)).toHaveLength(1)
  })

  it('a plain flush leaves the wait running', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('kept typing')
    await notes.flush()
    expect(await versions(storage, id)).toEqual([])
    await advance(REVISION_PAUSE_MS)
    expect(await versions(storage, id)).toHaveLength(1)
  })

  it('trash takes the pending version before the note goes', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('last words')
    await notes.trash(id)
    expect((await versions(storage, id)).map((v) => v.text)).toEqual(['last words'])
    await advance(REVISION_EVERY_MS + REVISION_PAUSE_MS)
    expect(await versions(storage, id)).toHaveLength(1)
  })
})

describe('writes', () => {
  it('a failed write is logged with its code, not retried, and the next edit versions the newer text', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    const put = storage.putRevision.bind(storage)
    let refuse = true
    storage.putRevision = (revision) => (refuse ? Promise.reject('E_STORAGE_BUSY') : put(revision))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await type('lost version')
      await advance(REVISION_PAUSE_MS)
      await notes.flush()
      expect(warn).toHaveBeenCalledWith('W_REVISION_FAILED', 'E_STORAGE_BUSY')
    } finally {
      warn.mockRestore()
    }
    refuse = false
    await advance(REVISION_EVERY_MS)
    expect(await versions(storage, id)).toEqual([])

    await type('lost version, then more')
    await advance(REVISION_PAUSE_MS)
    expect((await versions(storage, id)).map((v) => v.text)).toEqual(['lost version, then more'])
  })

  it('after a failed write, text back as the last stored version takes none', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    await type('stored')
    await advance(REVISION_PAUSE_MS)
    const put = storage.putRevision.bind(storage)
    storage.putRevision = () => Promise.reject('E_STORAGE_BUSY')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await type('refused')
      await advance(REVISION_PAUSE_MS)
      await notes.flush()
    } finally {
      warn.mockRestore()
    }
    storage.putRevision = put
    await type('stored')
    await advance(REVISION_PAUSE_MS)
    expect((await versions(storage, id)).map((v) => v.text)).toEqual(['stored'])
  })

  it('an edit while a version waits to be written starts a new wait and its own version', async () => {
    const { storage, notes } = service()
    const id = await notes.create()
    const type = await editorFor(notes, id)
    const put = storage.putRevision.bind(storage)
    let open!: () => void
    const gate = new Promise<void>((resolve) => (open = resolve))
    storage.putRevision = async (revision) => {
      await gate
      return put(revision)
    }
    await type('queued')
    await advance(REVISION_PAUSE_MS)
    const queuedAt = time
    await type('queued, edited')
    const editedAt = time
    expect(await versions(storage, id)).toEqual([])

    open()
    await notes.flush()
    expect(await versions(storage, id)).toEqual([{ at: queuedAt, text: 'queued' }])
    await advance(REVISION_PAUSE_MS)
    expect(await versions(storage, id)).toEqual([
      { at: queuedAt, text: 'queued' },
      { at: editedAt + REVISION_PAUSE_MS, text: 'queued, edited' },
    ])
  })
})
