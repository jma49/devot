// The local HTTP API's calls, as the main window's core runs them. Rust
// (src-tauri/src/http_api) listens, checks every guard, routes a request to
// one of these calls with its arguments checked, and hands it to the window;
// the core runs it through the AI service, so the API sees and changes only
// what AI may (notebooks with Allow AI Access on), and writes like an outside
// edit: bodies as Yjs operations, metadata by HLC.
import type { AiNote, AiNoteAppend, AiNoteUpdate, AiPatch, AiService } from './ai'
import {
  APPEND_POSITIONS,
  APPEND_SEPARATORS,
  type AppendPosition,
  type AppendSeparator,
} from './append'
import { AUTHORSHIP_ID, cleanWriterName, newWriter, type Writer } from './authorship'
import { fromBase64, toBase64 } from './base64'
import { NOTE_STATUSES, type NoteStatus } from './storage'
import type { StorageAdapter } from './storage'
import { checkUpload, fileUri } from './files'

export const HTTP_API_OPS = [
  'notebooks.list',
  'notebooks.create',
  'tags.list',
  'notes.search',
  'notes.create',
  'notes.read',
  'notes.update',
  'notes.append',
  'notes.trash',
  'notes.files.create',
] as const
export type HttpApiOp = (typeof HTTP_API_OPS)[number]

/** The calls a read-only token may not make; Rust refuses them first. */
export const HTTP_API_WRITES: readonly HttpApiOp[] = [
  'notebooks.create',
  'notes.create',
  'notes.update',
  'notes.append',
  'notes.trash',
  'notes.files.create',
]

/** The notes a write changes when it changes nothing else (no note made or trashed, no tag made); undefined for any other write. */
export function notesOnlyWritten(call: HttpApiCall): string[] | undefined {
  if (call.note === null) return undefined
  if (call.op === 'notes.append') return [call.note]
  if (call.op === 'notes.update' && call.args['tags'] === undefined) return [call.note]
  return undefined
}

export interface HttpApiCall {
  op: HttpApiOp
  /** The note a call is about (read, update, trash). */
  note: string | null
  args: Readonly<Record<string, unknown>>
  /** The MCP client a call of the bridge writes for (ADR 0012); Rust names one for its token alone. */
  client?: HttpApiClient
}

export interface HttpApiClient {
  name: string
  session: string
}

export interface HttpApiRequest {
  id: number
  call: HttpApiCall
}

const isOp = (value: unknown): value is HttpApiOp =>
  typeof value === 'string' && (HTTP_API_OPS as readonly string[]).includes(value)

/** The event's payload as Rust sends it, or null for any other shape. */
export function readHttpApiRequest(payload: unknown): HttpApiRequest | null {
  if (typeof payload !== 'object' || payload === null) return null
  const { id, op, note, args, client } = payload as Record<string, unknown>
  if (!Number.isSafeInteger(id) || (id as number) < 0 || !isOp(op)) return null
  if (note !== null && typeof note !== 'string') return null
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return null
  const call: HttpApiCall = { op, note, args: args as Record<string, unknown> }
  if (client === undefined) return { id: id as number, call }
  const named = readClient(client)
  return named ? { id: id as number, call: { ...call, client: named } } : null
}

function readClient(value: unknown): HttpApiClient | null {
  if (typeof value !== 'object' || value === null) return null
  const { name, session } = value as Record<string, unknown>
  if (typeof name !== 'string' || typeof session !== 'string') return null
  return AUTHORSHIP_ID.test(session) ? { name: cleanWriterName(name), session } : null
}

/** Who a call writes as (ADR 0007): the bridge's client as MCP, anything else as the HTTP API. */
export function writerOfCall(call: HttpApiCall, http: Writer): Writer {
  if (!call.client) return http
  return {
    ...newWriter('mcp', call.client.name, http.process),
    session: call.client.session,
  }
}

const invalid = () => new Error('E_HTTP_API_ARGS_INVALID')

function text(args: HttpApiCall['args'], key: string): string {
  const value = args[key]
  if (typeof value !== 'string') throw invalid()
  return value
}

function optionalText(args: HttpApiCall['args'], key: string): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw invalid()
  return value
}

function noteId(call: HttpApiCall): string {
  if (call.note === null) throw invalid()
  return call.note
}

function patchesOf(value: unknown): AiPatch[] {
  if (!Array.isArray(value)) throw invalid()
  return value.map((patch: unknown) => {
    const { find, replace } = (patch ?? {}) as Record<string, unknown>
    if (typeof find !== 'string' || typeof replace !== 'string') throw invalid()
    return { find, replace }
  })
}

function tagsOf(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((name) => typeof name === 'string')) throw invalid()
  return value as string[]
}

function statusOf(value: unknown): NoteStatus {
  if (!(NOTE_STATUSES as readonly unknown[]).includes(value)) throw invalid()
  return value as NoteStatus
}

function updateOf(call: HttpApiCall): AiNoteUpdate {
  const { args } = call
  const title = optionalText(args, 'title')
  const markdown = optionalText(args, 'markdown')
  const notebook = optionalText(args, 'notebook')
  if (markdown !== undefined && args['patches'] !== undefined) {
    throw new Error('E_AI_BODY_CONFLICT')
  }
  return {
    id: noteId(call),
    ...(title === undefined ? {} : { title }),
    ...(markdown !== undefined
      ? { body: { markdown } }
      : args['patches'] !== undefined
        ? { body: { patches: patchesOf(args['patches']) } }
        : {}),
    ...(notebook === undefined ? {} : { notebook }),
    ...(args['tags'] === undefined ? {} : { tags: tagsOf(args['tags']) }),
    ...(args['status'] === undefined ? {} : { status: statusOf(args['status']) }),
  }
}

function appendOf(call: HttpApiCall): AiNoteAppend {
  const { args } = call
  const heading = optionalText(args, 'heading')
  const position = args['position'] ?? 'append'
  const separator = args['separator'] ?? 'newline'
  if (!(APPEND_POSITIONS as readonly unknown[]).includes(position)) throw invalid()
  if (!(APPEND_SEPARATORS as readonly unknown[]).includes(separator)) throw invalid()
  return {
    id: noteId(call),
    text: text(args, 'text'),
    position: position as AppendPosition,
    separator: separator as AppendSeparator,
    ...(heading === undefined ? {} : { heading }),
  }
}

const iso = (ms: number) => new Date(ms).toISOString()

const noteJson = (note: AiNote) => ({
  ...note,
  createdAt: iso(note.createdAt),
  updatedAt: iso(note.updatedAt),
})

/** The JSON a call answers with; a failure throws its code (E_NOTE_NOT_FOUND for anything AI may not see). */
export async function runHttpApiCall(
  ai: AiService,
  call: HttpApiCall,
  files?: { storage: Pick<StorageAdapter, 'putFile'>; newId: () => string },
): Promise<unknown> {
  const { args } = call
  switch (call.op) {
    case 'notes.files.create': {
      const note = noteId(call)
      await ai.read(note)
      if (!files) throw new Error('E_HTTP_API_UNAVAILABLE')
      if (new TextEncoder().encode(JSON.stringify(args)).length > 2 * 1024 * 1024)
        throw new Error('E_HTTP_BODY_TOO_LARGE')
      const encoded = text(args, 'data')
      if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))
        throw new Error('E_FILE_BODY_INVALID')
      let data: Uint8Array
      try {
        data = fromBase64(encoded)
      } catch {
        throw new Error('E_FILE_BODY_INVALID')
      }
      if (toBase64(data) !== encoded) throw new Error('E_FILE_BODY_INVALID')
      const meta = { id: files.newId(), noteId: note, name: text(args, 'name') }
      if (checkUpload(meta, data) !== text(args, 'type')) throw new Error('E_FILE_TYPE_REFUSED')
      await files.storage.putFile(meta, data)
      return { id: meta.id, url: fileUri(meta.id) }
    }
    case 'notebooks.list':
      return { notebooks: await ai.notebooks() }
    case 'notebooks.create': {
      const parent = optionalText(args, 'parent')
      return ai.createNotebook(
        parent === undefined ? { name: text(args, 'name') } : { name: text(args, 'name'), parent },
      )
    }
    case 'tags.list':
      return { tags: await ai.tags() }
    case 'notes.search': {
      const limit = args['limit']
      if (limit !== undefined && !Number.isSafeInteger(limit)) throw invalid()
      const hits = await ai.search(text(args, 'query'), limit as number | undefined)
      return { results: hits.map((hit) => ({ ...hit, updatedAt: iso(hit.updatedAt) })) }
    }
    case 'notes.create': {
      const match = args['notebookMatch']
      if (match !== undefined && match !== 'id' && match !== 'name') throw invalid()
      return ai.create({
        title: text(args, 'title'),
        markdown: text(args, 'markdown'),
        notebook: text(args, 'notebook'),
        ...(match === undefined ? {} : { notebookMatch: match }),
      })
    }
    case 'notes.read':
      return noteJson(await ai.read(noteId(call)))
    case 'notes.update':
      return noteJson(await ai.update(updateOf(call)))
    case 'notes.append':
      return noteJson(await ai.append(appendOf(call)))
    case 'notes.trash':
      return { ...(await ai.trash(noteId(call))), trashed: true }
  }
}
