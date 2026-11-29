import type * as Y from 'yjs'
import type { AgentWriteRow } from '../authorship'
import type { Clock } from '../hlc'
import type { NoteRecord, StorageAdapter } from '../storage'
import type { NoteServiceOptions } from './types'

export type Timer = ReturnType<typeof setTimeout>

/** Whether a note has edits no version holds yet: if so, the pause since the last edit and the longest wait since the first one, whichever ends first, take it (see createVersions). */
export type RevisionPhase = { kind: 'idle' } | { kind: 'pending'; pause: Timer; every: Timer }

export type NoteMeta = Omit<NoteRecord, 'bodyMd' | 'ydoc' | 'agentWrites'>

/** A record of a note in memory: its body is read from the note's document, so the record cannot hold a stored one. */
export type HeldRecord = NoteMeta & {
  bodyMd?: never
  ydoc?: never
  agentWrites?: never
}

/** Why a note left memory for good: calls that still hold it fail as they would once it is stored so. */
export type Gone = 'trashed' | 'purged'

export const goneError = (gone: Gone) =>
  new Error(gone === 'trashed' ? 'E_NOTE_TRASHED' : 'E_NOTE_NOT_FOUND')

export interface Live {
  record: HeldRecord
  saved: HeldRecord
  doc: Y.Doc
  /** `doc` encoded, as read, sent or last saved, until anything changes it: an open sends it as it is. Only a note that keepsState holds one. */
  state: Uint8Array | undefined
  /** The byte length of the note's Yjs state as last read or written (see saveDelay). */
  stateBytes: number
  timer: Timer | undefined
  edits: number
  savedEdits: number
  /** Changes to `doc` of any origin, counted. */
  changes: number
  /** `changes` when `doc` was as storage holds it at `saved.bodyVersion`: a save while it still is writes the fields alone (see write in saving.ts). */
  storedChanges: number
  queue: Promise<void>
  writes: number
  /** Service calls using the note now (see using): it stays in memory while any does. */
  users: number
  /** Set when a retried write took in a title another process gave the note; mergeStored reports it. */
  retitled: boolean
  /** The agent_writes rows storage holds of the note, as last written; undefined until the note's first write here, which derives them again, and none for a note made here. */
  rows: readonly AgentWriteRow[] | undefined
  failures: number
  retry: Timer | undefined
  /** Set from the moment the note's move to the Trash is being stored, or when it is let go as purged; undefined while it can still be written. */
  gone: Gone | undefined
  rev: {
    checked: boolean
    lastText: string | undefined
    phase: RevisionPhase
    title: { id: string; at: number; from: string } | undefined
  }
}

/** What the parts of one note service share: its options and the notes it knows of. */
export interface NoteContext {
  readonly options: NoteServiceOptions
  readonly storage: StorageAdapter
  readonly clock: Clock
  readonly newId: () => string
  readonly now: () => number
  /** Notes in memory, the least recently used first (see load and trim). */
  readonly live: Map<string, Live>
  readonly loading: Map<string, { note: Promise<Live>; users: number }>
  readonly holds: Map<string, number>
  /** The note whose last editor hold went most recently: it keeps its encoded state besides the held notes, so switching back to it sends that. */
  lastLeft: string | undefined
  /**
   * Notes another window may hold: the stored write last relayed to it, its body version, and when it last said so (see relayStored).
   * A `want` or `saved` only says the window has the note; its stored state is relayed when that write moves, checked by body version before any record read.
   */
  readonly heard: Map<string, { seen: string | undefined; version: number | undefined; at: number }>
  readonly coldWrites: Map<string, Promise<void>>
  readonly failing: Map<string, string>
}

export function createContext(options: NoteServiceOptions): NoteContext {
  const { storage, clock, newId } = options
  return {
    options,
    storage,
    clock,
    newId,
    now: options.now ?? Date.now,
    live: new Map(),
    loading: new Map(),
    holds: new Map(),
    lastLeft: undefined,
    heard: new Map(),
    coldWrites: new Map(),
    failing: new Map(),
  }
}
