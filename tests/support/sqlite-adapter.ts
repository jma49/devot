// better-sqlite3 implementation of the core StorageAdapter, used by the tests. Its SQL matches the Rust store (src-tauri/src/storage),
// and it applies the same migration files, bundled in at build time.
/// <reference types="vite/client" />

import Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { AiStorage } from '../../src/core/ai'
import type { AgentWriteRow } from '../../src/core/authorship'
import { checkUpload } from '../../src/core/files'
import { noteLinks } from '../../src/core/links'
import { checkNote, checkNoteMeta } from '../../src/core/noteLimits'
import {
  checkDrawings,
  readDrawings,
  type NoteDrawingsRecord,
} from '../../src/core/plugins/drawings'
import { isHlcText } from '../../src/core/hlc'
import { isNotebookIcon } from '../../src/core/notebookIcons'
import {
  bodyExcerpt,
  excerptTerms,
  foldText,
  ftsQuery,
  indexable,
  scanFolding,
} from '../../src/core/search'
import type {
  SyncEntry,
  SyncFileMeta,
  SyncLocal,
  SyncPending,
  SyncStore,
} from '../../src/core/sync/store'
import { isTagColor, isTagColorValue } from '../../src/core/tags'
import { writeWelcomeSeed } from '../../src/core/welcome'
import type {
  ActivityData,
  ActivityNote,
  ActivityRevision,
  AgentWriteSummary,
  BookRecord,
  CompactableVersion,
  NoteBody,
  NoteHead,
  NoteTagRecord,
  NoteQuery,
  NoteRecord,
  NoteStatus,
  NoteSummary,
  RevisionKind,
  RevisionRecord,
  RevisionSummary,
  SavedSearchRecord,
  StorageAdapter,
  TagRecord,
  TextCondition,
  TrashedNote,
} from '../../src/core/storage'
import { MAX_BODY_IDS, MAX_HEAD_CHARS, MAX_PUT_BOOKS } from '../../src/core/storage'
import { tempDir } from './temp-dirs'

/**
 * The text a search field looks in. With ranked text, a body is read from
 * the note's row only once the note has come out of the ranked matches
 * (`ranked`, by rank), so only the bodies of the matches up to a page of
 * results are read; otherwise from the row the list's index points to.
 */
const textColumn = (field: TextCondition['field'], ranked: boolean) => {
  const body = ranked ? '(SELECT body_md FROM notes b WHERE b.rowid = n.rid)' : 'n.body_md'
  return field === 'title' ? 'n.title' : field === 'body' ? body : `n.title || char(10) || ${body}`
}

/** The text in the note's images, which counts as body (schema v30). */
const imageColumn = (ranked: boolean) =>
  `coalesce((SELECT text FROM note_image_text i WHERE i.rowid = ${ranked ? 'n.rid' : 'n.rowid'}), '')`

const inImages = (field: TextCondition['field']) => field !== 'title'

/** As the Tauri commands refuse: a delete time needs its stamp, while a live record may carry one. */
const refuseUnstampedDelete = (
  record: { deletedAt: number | null; deletedHlc: string | null },
  code: string,
) => {
  if (record.deletedAt !== null && record.deletedHlc === null) throw new Error(code)
}

/**
 * The notes found only once the text in their images counts, after every
 * note found by its own text (a score of 0 ranks after any of bm25's, which
 * are below 0). The Rust store's `image_hits` builds the same.
 */
const imageHits = (
  ranked: readonly TextCondition[],
  all: string,
  param: (value: string) => string,
) => {
  const anyOf = (value: string) => ftsQuery([{ field: 'any', value }])
  const inImage = ranked.filter((t) => inImages(t.field)).map((t) => anyOf(t.value))
  if (!inImage.length) return ''
  const any = param(inImage.join(' OR '))
  const each = ranked.map((t) => {
    const text = `rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ${param(ftsQuery([t]))})`
    return inImages(t.field)
      ? `(${text} OR rowid IN (SELECT rowid FROM note_image_text
           WHERE note_image_text MATCH ${param(anyOf(t.value))}))`
      : text
  })
  return `
          UNION ALL
          SELECT rowid AS rid, 0.0 AS score FROM note_image_text
           WHERE note_image_text MATCH ${any}
             AND rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ${all})
             AND ${each.join(' AND ')}`
}

/**
 * The clause for text too short for the trigram index: it scans the field's
 * text, folded as the index folds case (`devot_fold`, see `scanFolding`
 * for the cheaper ways that find the same), the title and the body apart
 * when the text has no line break (only such text could run from the title
 * into the body). The Rust store's `scan_clause` builds the same.
 */
const scanClause = (t: TextCondition, ranked: boolean, value: string) => {
  const folding = scanFolding(t.value)
  const columns =
    t.field === 'any' && !t.value.includes('\n')
      ? [textColumn('title', ranked), textColumn('body', ranked)]
      : [textColumn(t.field, ranked)]
  if (inImages(t.field)) columns.push(imageColumn(ranked))
  // The Kelvin sign matters only to a term with a k.
  const kelvin = /k/i.test(t.value)
  const found = columns.map((c) =>
    folding === 'none'
      ? `instr(${c}, ${value}) > 0`
      : folding === 'ascii'
        ? `instr(lower(${kelvin ? `replace(${c}, char(8490), 'k')` : c}), lower(${value})) > 0`
        : `instr(devot_fold(${c}), devot_fold(${value})) > 0`,
  )
  const any = found.length > 1 ? `(${found.join(' OR ')})` : found[0]!
  return t.negate ? `NOT ${any}` : any
}

const files = import.meta.glob<string>('../../src-tauri/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const migrations = Object.keys(files)
  .filter((f) => /\/\d{4}_[^/]+\.sql$/.test(f))
  .sort()
  .map((f) => files[f]!)

/** The schema version a fully migrated database reports. */
export const SCHEMA_VERSION = migrations.length

/**
 * What the activity heatmap reads (listActivity), with `@since`; the same
 * statements as the Rust store (storage/activity.rs, list_activity). Each reads
 * a covering index of migration 0012, never a table row (rows hold Yjs
 * states): only what falls in the window, and for each body version the
 * one before it (versions are ordered by time, then length, words and rowid).
 */
export const ACTIVITY_SQL = {
  notes: `SELECT id, created_at AS createdAt FROM notes INDEXED BY notes_created
     WHERE purged_at IS NULL AND created_at >= @since`,
  revisions: `SELECT r.note_id AS noteId, r.kind, r.at, r.length, r.words,
            CASE WHEN r.kind = 'body' THEN
              (SELECT p.length FROM revisions p INDEXED BY revisions_activity
                WHERE p.note_id = r.note_id AND p.kind = 'body'
                  AND (p.at, p.length, p.rowid) < (r.at, r.length, r.rowid)
                ORDER BY p.at DESC, p.length DESC, p.words DESC, p.rowid DESC LIMIT 1)
            END AS previous,
            CASE WHEN r.kind = 'body' THEN
              (SELECT p.words FROM revisions p INDEXED BY revisions_activity
                WHERE p.note_id = r.note_id AND p.kind = 'body'
                  AND (p.at, p.length, p.rowid) < (r.at, r.length, r.rowid)
                ORDER BY p.at DESC, p.length DESC, p.words DESC, p.rowid DESC LIMIT 1)
            END AS previousWords
     FROM revisions r INDEXED BY revisions_by_time
     WHERE r.at >= @since AND r.kind IN ('body', 'title')
       AND (r.kind = 'title' OR r.value IS NULL)`,
  /** The same, for the notes in `@ids` (a JSON array) only: each note's versions from `@since` on, from migration 0013's revisions_history. */
  noteRevisions: `SELECT r.note_id AS noteId, r.kind, r.at, r.length, r.words,
            CASE WHEN r.kind = 'body' THEN
              (SELECT p.length FROM revisions p INDEXED BY revisions_activity
                WHERE p.note_id = r.note_id AND p.kind = 'body'
                  AND (p.at, p.length, p.rowid) < (r.at, r.length, r.rowid)
                ORDER BY p.at DESC, p.length DESC, p.words DESC, p.rowid DESC LIMIT 1)
            END AS previous,
            CASE WHEN r.kind = 'body' THEN
              (SELECT p.words FROM revisions p INDEXED BY revisions_activity
                WHERE p.note_id = r.note_id AND p.kind = 'body'
                  AND (p.at, p.length, p.rowid) < (r.at, r.length, r.rowid)
                ORDER BY p.at DESC, p.length DESC, p.words DESC, p.rowid DESC LIMIT 1)
            END AS previousWords
     FROM revisions r INDEXED BY revisions_history
     WHERE r.note_id IN (SELECT value FROM json_each(@ids)) AND r.at >= @since
       AND r.kind IN ('body', 'title') AND (r.kind = 'title' OR r.value IS NULL)`,
} as const

/**
 * The agent_writes index (docs/adr/0007-authorship-by-yjs-item-ids.md), the
 * same statements as the Rust store's (storage/agent_writes.rs; a test compares them).
 * A note's rows are replaced with each write that carries them, keeping
 * `seen` of the rows it still has. The list keeps every unseen row, however
 * old, so a note whose writes are all older than the newest `limit` still
 * shows its mark, its unseen count and its notice.
 */
export const AGENT_WRITES_SQL = {
  keep: `DELETE FROM agent_writes
     WHERE note_id = @noteId AND write_id NOT IN (SELECT value FROM json_each(@ids))`,
  put: `INSERT INTO agent_writes (note_id, write_id, kind, name, at, created, seen)
     VALUES (@noteId, @writeId, @kind, @name, @at, @created, @kind = 'aiEdit')
     ON CONFLICT (note_id, write_id) DO UPDATE SET
       kind = excluded.kind, name = excluded.name, at = excluded.at, created = excluded.created`,
  list: `SELECT w.note_id AS noteId, w.write_id AS writeId, w.kind, w.name, w.at, w.created, w.seen
     FROM agent_writes w JOIN notes n ON n.id = w.note_id
     WHERE w.seen = 0 AND n.deleted_at IS NULL AND n.purged_at IS NULL
     UNION ALL
     SELECT w.note_id, w.write_id, w.kind, w.name, w.at, w.created, w.seen
     FROM (SELECT x.at, x.note_id, x.write_id FROM agent_writes x JOIN notes m ON m.id = x.note_id
       WHERE m.deleted_at IS NULL AND m.purged_at IS NULL
       ORDER BY x.at DESC, x.note_id, x.write_id LIMIT @limit) t
     JOIN agent_writes w ON w.note_id = t.note_id AND w.write_id = t.write_id AND w.seen = 1
     JOIN notes n ON n.id = w.note_id AND n.deleted_at IS NULL AND n.purged_at IS NULL
     ORDER BY at DESC, noteId, writeId`,
  authored: `SELECT DISTINCT w.note_id FROM agent_writes w
     JOIN notes n ON n.id = w.note_id
     WHERE n.deleted_at IS NULL AND n.purged_at IS NULL`,
  seen: `UPDATE agent_writes SET seen = 1
     WHERE note_id = @noteId AND seen = 0 AND write_id IN (SELECT value FROM json_each(@ids))`,
  purge: `DELETE FROM agent_writes WHERE note_id = @noteId`,
} as const

/**
 * Revision history and its compaction (src/core/revisions.ts), the same
 * statements as the Rust store's (storage/revisions.rs; a test compares them).
 * The reads go through covering indexes (migration 0013's
 * revisions_history, and revisions_by_time), never a version's Yjs state.
 */
export const REVISION_SQL = {
  /** A note's revisions, newest first. */
  history: `SELECT id, note_id, kind, at, length, value FROM revisions
     WHERE note_id = @noteId ORDER BY at DESC, id DESC`,
  /**
   * The plain body versions (a baseline is kept, so left out) of the first
   * `@limit` notes, by ID after `@after`, with one taken at or after `@from`
   * and before `@to`, and more than one taken before `@to`; by note, newest
   * first. Only the window's versions are scanned, and each such note's.
   */
  compactable: `SELECT note_id AS noteId, id, at FROM revisions INDEXED BY revisions_history
     WHERE kind = 'body' AND value IS NULL AND note_id IN (
       SELECT w.note_id FROM (
         SELECT DISTINCT note_id FROM revisions INDEXED BY revisions_by_time
          WHERE at >= @from AND at < @to AND kind = 'body' AND value IS NULL
            AND note_id > @after) w
        WHERE (SELECT COUNT(*) FROM revisions p INDEXED BY revisions_history
                WHERE p.note_id = w.note_id AND p.at < @to
                  AND p.kind = 'body' AND p.value IS NULL) > 1
        ORDER BY w.note_id LIMIT @limit)
     ORDER BY note_id, at DESC, id DESC`,
  /** Deletes one plain body version; never an event or a baseline. */
  compactDrop: `DELETE FROM revisions WHERE id = @id AND kind = 'body' AND value IS NULL`,
  /** Records when the last sweep ran. */
  compactSwept: `INSERT INTO compaction (id, swept_at) VALUES (1, @at)
     ON CONFLICT (id) DO UPDATE SET swept_at = excluded.swept_at`,
  /** When the last sweep ran. */
  lastCompaction: `SELECT swept_at AS sweptAt FROM compaction WHERE id = 1`,
} as const

/**
 * What sync keeps beside the notes (schema v19), the same statements as the
 * Rust store's (storage/sync.rs; a test compares them).
 */
export const SYNC_SQL = {
  /** Records written since the engine last looked, by their random upload key, from the partial index sync_pending. */
  pending: `SELECT id, edits, upload_key AS uploadKey FROM sync_records
     WHERE edits <> synced AND upload_key > @after ORDER BY upload_key LIMIT @limit`,
  pendingCount: `SELECT COUNT(*) AS n FROM sync_records WHERE edits <> synced`,
  entry: `SELECT id, kind, version, tag, fingerprint, body_hlc AS bodyHlc, body_fp AS bodyFp, edits, synced
     FROM sync_records WHERE id = @id`,
  /** Keeps `edits`, which only storage's triggers move on. */
  put: `INSERT INTO sync_records (id, kind, version, tag, fingerprint, body_hlc, body_fp, synced)
     VALUES (@id, @kind, @version, @tag, @fingerprint, @bodyHlc, @bodyFp, @synced)
     ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, version = excluded.version,
       tag = excluded.tag, fingerprint = excluded.fingerprint, body_hlc = excluded.body_hlc,
       body_fp = excluded.body_fp, synced = excluded.synced`,
  state: `SELECT key, value FROM sync_state`,
  setState: `INSERT INTO sync_state (key, value) VALUES (@key, @value)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  /** A new vault epoch: nothing is on the relay, every record is pending, and the next backlog goes in a new order. */
  reset: `UPDATE sync_records SET version = 0, tag = '', fingerprint = '', synced = edits - 1,
       upload_key = lower(hex(randomblob(8))) || id`,
  /** The note's row as stored, trashed or purged. */
  note: `SELECT *, purged_at IS NOT NULL AS purged FROM notes WHERE id = @id`,
  noteTags: `SELECT note_id AS noteId, tag_id AS tagId, present, hlc FROM note_tags
     WHERE note_id = @id ORDER BY tag_id`,
  book: `SELECT * FROM books WHERE id = @id`,
  tag: `SELECT * FROM tags WHERE id = @id`,
  search: `SELECT * FROM saved_searches WHERE id = @id`,
  /** An attachment without its bytes; absent once it was purged (its entry is the tombstone). */
  file: `SELECT id, note_id AS noteId, note_hlc AS noteHlc, name, mime, size, created_at AS createdAt
     FROM files WHERE id = @id`,
  fileData: `SELECT data FROM files WHERE id = @id`,
  /**
   * Bytes are written once: a row that exists takes only its owner and the owner's clock, and only
   * from a newer owner as mergeFile orders them, so a hand-over written since the engine read the
   * row stays.
   */
  filePut: `INSERT INTO files (id, note_id, note_hlc, name, mime, size, data, created_at)
     VALUES (@id, @noteId, @noteHlc, @name, @mime, @size, @data, @createdAt)
     ON CONFLICT (id) DO UPDATE SET note_id = excluded.note_id, note_hlc = excluded.note_hlc
     WHERE excluded.note_hlc > files.note_hlc
       OR (excluded.note_hlc = files.note_hlc AND excluded.note_id > files.note_id)`,
  fileDelete: `DELETE FROM files WHERE id = @id`,
} as const

/** A note's kept plugin drawings (ADR 0030), the same statements as the Rust store's (storage/drawings.rs). */
export const DRAWINGS_SQL = {
  get: `SELECT note_id AS noteId, drawings, hlc FROM note_drawings WHERE note_id = @noteId`,
  /** The newer clock wins, as for every field of a note. */
  put: `INSERT INTO note_drawings (note_id, drawings, hlc) VALUES (@noteId, @drawings, @hlc)
     ON CONFLICT (note_id) DO UPDATE SET drawings = excluded.drawings, hlc = excluded.hlc
     WHERE excluded.hlc > note_drawings.hlc`,
  drop: `DELETE FROM note_drawings WHERE note_id = @noteId`,
  live: `SELECT 1 AS live FROM notes WHERE id = @noteId AND purged_at IS NULL`,
} as const

/**
 * The note list and the Trash, the same statements as the Rust store's
 * (storage/notes.rs; a test compares them). Each reads an index that covers it
 * (migration 0014), never a note's row: a note's small columns come after
 * its Markdown and its Yjs state, so reading them from the row walks every
 * overflow page of both.
 */
export const LIST_SQL = {
  /** Live notes outside `@excludeBook` (null for all), most recently updated first, at most `@limit` (-1 for all). */
  notes: `SELECT id, title, created_at AS createdAt, updated_at AS updatedAt, book_id AS bookId, status, pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds,
            body_version AS bodyVersion
     FROM notes INDEXED BY notes_list
     WHERE deleted_at IS NULL AND (@excludeBook IS NULL OR book_id IS NULL OR book_id <> @excludeBook)
     ORDER BY updated_at DESC, id DESC LIMIT @limit`,
  /** The list's rows for the live notes among `@ids` (a JSON array), looked up by ID, in list order. */
  summaries: `SELECT id, title, created_at AS createdAt, updated_at AS updatedAt, book_id AS bookId, status, pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds,
            body_version AS bodyVersion
     FROM notes
     WHERE id IN (SELECT value FROM json_each(@ids)) AND deleted_at IS NULL
     ORDER BY updated_at DESC, id DESC`,
  /** Titles and bodies of the notes among `@ids` (a JSON array) that are not purged, in the order asked. */
  bodies: `SELECT n.id, n.title, n.body_md AS bodyMd FROM json_each(@ids) j JOIN notes n ON n.id = j.value
     WHERE n.purged_at IS NULL ORDER BY j.key`,
  /** The start (`@chars`) of each of `@ids` that opens with a front matter fence. */
  heads: `SELECT n.id, substr(n.body_md, 1, @chars) AS head FROM json_each(@ids) j JOIN notes n ON n.id = j.value
     WHERE n.purged_at IS NULL AND substr(n.body_md, 1, 3) = '---' ORDER BY j.key`,
  /**
   * Backlinks (`@id`, `@excludeBook`, `@limit`): the list's index in its order, keeping the notes
   * the link index has as linking to the note, so it stops at a page and reads no row.
   */
  backlinks: `SELECT id, title, created_at AS createdAt, updated_at AS updatedAt, book_id AS bookId, status, pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = notes.id AND nt.present = 1) AS tagIds,
            body_version AS bodyVersion
     FROM notes INDEXED BY notes_list
     WHERE deleted_at IS NULL AND purged_at IS NULL AND id <> @id
       AND (book_id IS NULL OR book_id <> @excludeBook)
       AND id IN (SELECT source_id FROM links WHERE target_id = @id)
     ORDER BY updated_at DESC, id DESC LIMIT @limit`,
  /** The graph's links: the link index in its key's order, keeping links between two different live notes outside `@excludeBook`. */
  linkGraph: `SELECT l.source_id, l.target_id FROM links l
     JOIN notes s ON s.id = l.source_id
     JOIN notes t ON t.id = l.target_id
     WHERE l.source_id <> l.target_id
       AND s.deleted_at IS NULL AND s.purged_at IS NULL AND (s.book_id IS NULL OR s.book_id <> @excludeBook)
       AND t.deleted_at IS NULL AND t.purged_at IS NULL AND (t.book_id IS NULL OR t.book_id <> @excludeBook)
     ORDER BY l.source_id, l.target_id LIMIT @limit`,
  graphNotes: `SELECT id, title FROM notes WHERE id IN (SELECT value FROM json_each(@ids))`,
  /** Notes in the Trash (not purged), most recently deleted first. */
  trash: `SELECT id, title, deleted_at AS deletedAt, book_id AS bookId FROM notes INDEXED BY notes_trash
     WHERE deleted_at IS NOT NULL AND purged_at IS NULL ORDER BY deleted_at DESC, id DESC`,
} as const

/**
 * A search as SQL, the same as the Rust store builds (storage/search.rs,
 * search_sql): every condition is one clause of a WHERE, so the limit
 * applies after all of them. Live notes come from the list's index
 * (notes_list), never from their rows: ranked text matches the trigram
 * index first (`hits`, with each match's rank), and the list's index joins
 * them, through an index SQLite builds for the query. So a ranked search
 * walks the whole list index even for one match (O(notes), about 2.5 ms
 * for 50,000 notes): letting the matches drive the join would read each
 * match's row through its blobs, which costs twice as much once a word is
 * in many notes (see list-cost.test.ts). Text under three characters is
 * scanned: it reads bodies. With ranked text, the matches meeting every
 * other condition are put in rank order first (`ranked`), and the scan
 * reads them in that order, which also gives the results' order: so it
 * stops once a page of results is full, instead of reading the body of
 * every match (#48). Ties go to the newer note, then by ID, as the note
 * list orders them.
 */
export function searchStatement(
  query: NoteQuery,
  limit: number,
): { sql: string; params: Record<string, string | number> } {
  const params: Record<string, string | number> = { limit }
  const param = (value: string) => {
    const name = `p${Object.keys(params).length}`
    params[name] = value
    return `@${name}`
  }
  const ranked = query.text.filter((t) => !t.negate && indexable(t.value))
  const where = ['n.deleted_at IS NULL', 'n.purged_at IS NULL']
  const scans: string[] = []
  for (const t of query.text) {
    if (indexable(t.value)) {
      if (t.negate) {
        where.push(
          `n.rowid NOT IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH ${param(ftsQuery([t]))})`,
        )
        if (inImages(t.field)) {
          where.push(
            `n.rowid NOT IN (SELECT rowid FROM note_image_text WHERE note_image_text MATCH ${param(ftsQuery([{ field: 'any', value: t.value }]))})`,
          )
        }
      }
    } else {
      scans.push(scanClause(t, ranked.length > 0, param(t.value)))
    }
  }
  for (const set of query.sets) {
    const ids = `(SELECT value FROM json_each(${param(JSON.stringify(set.ids))}))`
    if (set.kind === 'book') {
      where.push(
        set.negate ? `(n.book_id IS NULL OR n.book_id NOT IN ${ids})` : `n.book_id IN ${ids}`,
      )
    } else if (set.kind === 'status') {
      where.push(`n.status ${set.negate ? 'NOT IN' : 'IN'} ${ids}`)
    } else {
      where.push(
        `${set.negate ? 'NOT ' : ''}EXISTS (SELECT 1 FROM note_tags nt
           WHERE nt.note_id = n.id AND nt.present = 1 AND nt.tag_id IN ${ids})`,
      )
    }
  }
  if (query.pinned != null) where.push(query.pinned ? 'n.pinned = 1' : 'n.pinned = 0')
  const all = ranked.length ? param(ftsQuery(ranked)) : ''
  const hits = ranked.length
    ? `WITH hits AS MATERIALIZED (SELECT rowid AS rid, bm25(notes_fts) AS score
          FROM notes_fts WHERE notes_fts MATCH ${all}${imageHits(ranked, all, param)})`
    : ''
  // Ranked text and a scan: the matches meeting every other condition, in
  // rank order. The scan reads them in that order and stops at a page only
  // because SQLite keeps a MATERIALIZED CTE's order and uses it for the
  // same ORDER BY outside (the results stay right if it did not, only
  // slower; list-cost.test.ts checks the plan and how many bodies are read).
  const early = hits !== '' && scans.length > 0
  const select = `SELECT n.id, n.title, n.created_at AS createdAt, n.updated_at AS updatedAt, n.book_id AS bookId, n.status, n.pinned,
            (SELECT group_concat(nt.tag_id) FROM note_tags nt
               JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
              WHERE nt.note_id = n.id AND nt.present = 1) AS tagIds,
            n.body_version AS bodyVersion`
  const source = early
    ? `${hits},
        ranked AS MATERIALIZED (SELECT n.rowid AS rid, h.score, n.id, n.title, n.created_at,
            n.updated_at, n.book_id, n.status, n.pinned, n.body_version
          FROM notes n INDEXED BY notes_list JOIN hits h ON h.rid = n.rowid
          WHERE ${where.join('\n  AND ')}
          ORDER BY h.score, n.updated_at DESC, n.id DESC)
     ${select} FROM ranked n`
    : `${hits} ${select} FROM notes n INDEXED BY notes_list${hits ? ' JOIN hits h ON h.rid = n.rowid' : ''}`
  const conditions = early ? scans : [...where, ...scans]
  const sql = [
    source,
    `WHERE ${conditions.join('\n  AND ')}`,
    `ORDER BY ${hits ? `${early ? 'n' : 'h'}.score, ` : ''}n.updated_at DESC, n.id DESC`,
    'LIMIT @limit',
  ].join('\n')
  return { sql, params }
}

/**
 * Re-indexes one stale note (`@rowid`) by rowid, without tokenizing its old text.
 * A note that is not stale is left alone; searches and purges catch up first.
 * The same statements as the Rust store's (storage/search.rs,
 * CATCH_UP_SQL; a test compares them).
 */
export const CATCH_UP_SQL = [
  `DELETE FROM notes_fts WHERE rowid = @rowid
          AND EXISTS (SELECT 1 FROM search_stale WHERE rowid = @rowid)`,
  `INSERT INTO notes_fts (rowid, title, body_md)
       SELECT rowid, title, body_md FROM notes WHERE rowid = @rowid
          AND EXISTS (SELECT 1 FROM search_stale WHERE rowid = @rowid)`,
  'DELETE FROM search_stale WHERE rowid = @rowid',
] as const

/**
 * Run when a note (`@id`) is purged, before its attachments are deleted:
 * gives each attachment of the note that another note, not purged, still
 * shows (its Markdown holds the address `devot://file/<id>`) to that note, a
 * live one before one in the Trash, then the smallest ID. A link can reach
 * another note without a copy (cut or dragged Markdown, Paste as Plain Text,
 * an outside writer, a restored version, an old duplicate), and its image must stay.
 * The search index finds those notes (a phrase match, so no note is read
 * whole); it ignores case, so `instr` checks the address as written. The
 * same statement as the Rust store's (storage/purge.rs, HAND_OVER_FILES_SQL;
 * a test compares them).
 */
export const HAND_OVER_FILES_SQL = `UPDATE files SET note_hlc = MAX(note_hlc, @hlc), note_id = COALESCE((
       SELECT n.id FROM notes_fts JOIN notes n ON n.rowid = notes_fts.rowid
        WHERE notes_fts MATCH 'body_md : "devot://file/' || replace(files.id, '"', '""') || '"'
          AND n.purged_at IS NULL AND n.id <> files.note_id
          AND instr(n.body_md, 'devot://file/' || files.id) > 0
        ORDER BY n.deleted_at IS NOT NULL, n.id LIMIT 1), note_id)
     WHERE note_id = @id`

interface Row {
  id: string
  title: string
  title_hlc: string
  body_md: string
  ydoc: Buffer
  body_version: number
  created_at: number
  updated_at: number
  book_id: string | null
  book_hlc: string
  status: NoteStatus
  status_hlc: string
  pinned: number
  pinned_hlc: string
  deleted_at: number | null
  deleted_hlc: string | null
  dates_hlc: string
}

interface SummaryRow {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  bookId: string | null
  status: NoteStatus
  pinned: number
  tagIds: string | null
  bodyVersion: number
}

interface RevisionRow {
  id: string
  note_id: string
  kind: RevisionKind
  at: number
  ydoc: Buffer | null
  length: number | null
  value: string | null
  words: number | null
}

const toRevision = (row: RevisionRow): RevisionRecord => ({
  id: row.id,
  noteId: row.note_id,
  kind: row.kind,
  at: row.at,
  ydoc: row.ydoc === null ? null : new Uint8Array(row.ydoc),
  length: row.length,
  value: row.value,
  words: row.words,
})

interface TagRow {
  id: string
  name: string
  name_hlc: string
  created_at: number
  updated_at: number
  deleted_at: number | null
  deleted_hlc: string | null
  color: string | null
  color_hlc: string
}

interface NoteTagRow {
  note_id: string
  tag_id: string
  present: number
  hlc: string
}

interface SavedSearchRow {
  id: string
  name: string
  name_hlc: string
  query: string
  query_hlc: string
  sort_key: string
  sort_key_hlc: string
  created_at: number
  updated_at: number
  deleted_at: number | null
  deleted_hlc: string | null
}

interface BookRow {
  id: string
  name: string
  name_hlc: string
  parent_id: string | null
  parent_hlc: string
  created_at: number
  updated_at: number
  deleted_at: number | null
  deleted_hlc: string | null
  ai_access: number
  ai_access_hlc: string
  sort_key: string
  sort_key_hlc: string
  icon: string | null
  icon_color: string | null
  icon_hlc: string
}

const toNote = (row: Row): NoteRecord => ({
  id: row.id,
  title: row.title,
  titleHlc: row.title_hlc,
  bodyMd: row.body_md,
  ydoc: new Uint8Array(row.ydoc),
  bodyVersion: row.body_version,
  bookId: row.book_id,
  bookHlc: row.book_hlc,
  status: row.status,
  statusHlc: row.status_hlc,
  pinned: row.pinned === 1,
  pinnedHlc: row.pinned_hlc,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  deletedHlc: row.deleted_hlc,
  datesHlc: row.dates_hlc,
})

const toBook = (row: BookRow, raw = false): BookRecord => ({
  id: row.id,
  name: row.name,
  nameHlc: row.name_hlc,
  parentId: row.parent_id,
  parentHlc: row.parent_hlc,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  deletedHlc: row.deleted_hlc,
  aiAccess: row.ai_access === 1,
  aiAccessHlc: row.ai_access_hlc,
  sortKey: row.sort_key,
  sortKeyHlc: row.sort_key_hlc,
  // A name or palette ID from a later version reads as unset, as in Rust; sync reads it as stored.
  icon: raw || isNotebookIcon(row.icon) ? row.icon : null,
  iconColor: raw || isTagColor(row.icon_color) ? (row.icon_color as BookRecord['iconColor']) : null,
  iconHlc: row.icon_hlc,
})

const toSavedSearch = (row: SavedSearchRow): SavedSearchRecord => ({
  id: row.id,
  name: row.name,
  nameHlc: row.name_hlc,
  query: row.query,
  queryHlc: row.query_hlc,
  sortKey: row.sort_key,
  sortKeyHlc: row.sort_key_hlc,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  deletedHlc: row.deleted_hlc,
})

const toTag = (row: TagRow, raw = false): TagRecord => ({
  id: row.id,
  name: row.name,
  nameHlc: row.name_hlc,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at,
  deletedHlc: row.deleted_hlc,
  color: raw || isTagColorValue(row.color) ? (row.color as TagRecord['color']) : null,
  colorHlc: row.color_hlc,
})

export interface SqliteAdapter extends StorageAdapter, AiStorage, SyncStore {
  close(): void
  db: Database.Database
  /** The schema version the database reports now. */
  schemaVersion(): number
  /**
   * Runs `work` in one transaction: every write it makes lands together or
   * not at all. Calls run one after another.
   */
  atomically<T>(work: () => Promise<T>): Promise<T>
  /** Re-indexes the notes saves left stale, as a search does first (CATCH_UP_SQL). */
  catchUpSearchIndex(): void
}

export interface OpenOptions {
  trace?: (sql: string) => void
  /**
   * Brings an older schema up to date (the default). Without it, a database
   * whose schema is not exactly this build's is refused, and a missing file
   * is not created: an outside writer leaves both to the app.
   */
  migrate?: boolean
}

/** The code for a failed open: an addon this Node cannot load is not a wrong path. */
export function openFailureCode(error: unknown, path: string, migrate: boolean): string {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'ERR_DLOPEN_FAILED') return 'E_STORAGE_MODULE_FAILED'
  return migrate || existsSync(path) ? 'E_STORAGE_OPEN_FAILED' : 'E_STORAGE_NOT_FOUND'
}

/** A path for a new database in a temporary folder, for a test that opens it itself (beforeAll, or more than once). */
export function tempSqlitePath(prefix: string): string {
  return join(tempDir(prefix), 'devot.sqlite')
}

/** An adapter on the database at `path`, closed when the test ends; closing it earlier is fine. */
export function openTempSqlite(path: string, open: OpenOptions = {}): SqliteAdapter {
  const adapter = openSqliteAdapter(path, open)
  onTestFinished(() => adapter.close())
  return adapter
}

/** An adapter on a new database in a temporary folder, closed when the test ends. */
export function tempSqliteAdapter(prefix: string, open: OpenOptions = {}): SqliteAdapter {
  return openTempSqlite(tempSqlitePath(prefix), open)
}

export function openSqliteAdapter(path: string, open: OpenOptions = {}): SqliteAdapter {
  const migrate = open.migrate ?? true
  let db: Database.Database
  try {
    db = new Database(path, {
      fileMustExist: !migrate,
      verbose: open.trace ? (message) => open.trace?.(String(message)) : undefined,
    })
  } catch (error) {
    throw new Error(openFailureCode(error, path, migrate), { cause: error })
  }
  try {
    // The same pragmas as the Rust store: WAL lets the app and an outside writer
    // share the file; the busy timeout waits out the other's writes. Every
    // write transaction begins IMMEDIATE, as the Rust store's do: one that
    // read first would fail at once when it then needs to write. Deleted
    // text is overwritten (secure_delete), so free pages keep none.
    // The SQL function the Rust store registers too (storage/search.rs): terms
    // too short for the trigram index are scanned with it, so they ignore
    // case in every script as the index does (SQLite's lower() is ASCII only).
    db.function('devot_fold', { deterministic: true }, (text) =>
      typeof text === 'string' ? foldText(text) : text,
    )
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = FULL')
    db.pragma('foreign_keys = ON')
    db.pragma('secure_delete = ON')

    const version = db.pragma('user_version', { simple: true }) as number
    if (version > SCHEMA_VERSION) throw new Error('E_STORAGE_SCHEMA_TOO_NEW')
    if (!migrate && version < SCHEMA_VERSION) throw new Error('E_STORAGE_SCHEMA_TOO_OLD')
    migrations.slice(version).forEach((sql, i) => {
      db.transaction(() => {
        db.exec(sql)
        db.pragma(`user_version = ${version + i + 1}`)
      }).immediate()
    })
  } catch (error) {
    db.close()
    throw error
  }

  const toSummary = (row: SummaryRow): NoteSummary => ({
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    bookId: row.bookId,
    status: row.status,
    pinned: row.pinned === 1,
    tagIds: row.tagIds ? row.tagIds.split(',') : [],
    bodyVersion: row.bodyVersion,
  })
  const countInBooks = db.prepare<[string], { bookId: string; notes: number }>(
    `SELECT book_id AS bookId, count(*) AS notes FROM notes
     WHERE deleted_at IS NULL AND book_id IN (SELECT value FROM json_each(?))
     GROUP BY book_id`,
  )
  const tagsOf = db.prepare<[string], { id: string; name: string }>(
    `SELECT t.id, t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
     WHERE nt.note_id = ? AND nt.present = 1`,
  )
  const tagsInBooks = db.prepare<[string], { id: string; name: string; notes: number }>(
    `SELECT t.id, t.name, count(*) AS notes FROM notes n
     JOIN note_tags nt ON nt.note_id = n.id AND nt.present = 1
     JOIN tags t ON t.id = nt.tag_id AND t.deleted_at IS NULL
     WHERE n.deleted_at IS NULL AND n.book_id IN (SELECT value FROM json_each(?))
     GROUP BY t.id`,
  )
  const list = db.prepare<[{ excludeBook: string | null; limit: number }], SummaryRow>(
    LIST_SQL.notes,
  )
  const summaries = db.prepare<[{ ids: string }], SummaryRow>(LIST_SQL.summaries)
  const bodyRows = db.prepare<[{ ids: string }], NoteBody>(LIST_SQL.bodies)
  const headRows = db.prepare<[{ ids: string; chars: number }], NoteHead>(LIST_SQL.heads)
  const get = db.prepare<[string], Row>('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL')
  const bodyMd = db.prepare<[string], { body_md: string }>('SELECT body_md FROM notes WHERE id = ?')
  const imageTextOf = db.prepare<[string], { text: string }>(
    'SELECT i.text FROM notes n JOIN note_image_text i ON i.rowid = n.rowid WHERE n.id = ?',
  )
  const getAny = db.prepare<[string], Row>('SELECT * FROM notes WHERE id = ? AND purged_at IS NULL')
  const trash = db.prepare<[], TrashedNote>(LIST_SQL.trash)
  const backlinks = db.prepare<[{ id: string; excludeBook: string; limit: number }], SummaryRow>(
    LIST_SQL.backlinks,
  )
  const linkGraph = db.prepare<
    [{ excludeBook: string; limit: number }],
    { source_id: string; target_id: string }
  >(LIST_SQL.linkGraph)
  const graphNotes = db.prepare<[{ ids: string }], { id: string; title: string }>(
    LIST_SQL.graphNotes,
  )
  // Wipes the content and keeps the tombstone; a purge is final.
  const purge = db.prepare(
    `UPDATE notes SET title = '', title_hlc = MAX(title_hlc, @hlc), body_md = '', ydoc = x'',
       deleted_at = COALESCE(deleted_at, @at), deleted_hlc = MAX(COALESCE(deleted_hlc, ''), @hlc),
       purged_at = @at
     WHERE id = @id AND purged_at IS NULL`,
  )
  // The search index takes a purged note's text out of its pages: same statement as the Rust
  // store (SEARCH_SECURE_DELETE_SQL, which says why only a purge turns it on). FTS5 refuses a
  // number that is not bound as an integer.
  const searchSecureDelete = db.prepare<[bigint]>(
    "INSERT INTO notes_fts (notes_fts, rank) VALUES ('secure-delete', ?)",
  )
  // As Rust's `purge_note`: only a trashed note or one with no text.
  const liveWithText = db.prepare(
    `SELECT 1 FROM notes WHERE id = ? AND purged_at IS NULL AND deleted_at IS NULL
       AND (title <> '' OR body_md <> '')`,
  )
  const dropLinks = db.prepare('DELETE FROM note_tags WHERE note_id = ?')
  // The link index: same statements as the Rust store (put_note, purge_note).
  const dropNoteLinks = db.prepare('DELETE FROM links WHERE source_id = ?')
  const addNoteLink = db.prepare('INSERT OR IGNORE INTO links (source_id, target_id) VALUES (?, ?)')
  const handOverFiles = db.prepare<[{ id: string; hlc: string }]>(HAND_OVER_FILES_SQL)
  const dropFiles = db.prepare('DELETE FROM files WHERE note_id = ?')
  // Revision history: same statements as the Rust store (storage/revisions.rs).
  const dropRevisions = db.prepare('DELETE FROM revisions WHERE note_id = ?')
  const keepAgentWrites = db.prepare(AGENT_WRITES_SQL.keep)
  const putAgentWrite = db.prepare(AGENT_WRITES_SQL.put)
  // As in SQL: the note's rows are replaced, each keeping whether it was seen.
  const replaceAgentWrites = (noteId: string, rows: readonly AgentWriteRow[]) => {
    keepAgentWrites.run({ noteId, ids: JSON.stringify(rows.map((w) => w.writeId)) })
    for (const row of rows) putAgentWrite.run({ noteId, ...row, created: row.created ? 1 : 0 })
  }
  const listAgentWrites = db.prepare<
    [{ limit: number }],
    Omit<AgentWriteSummary, 'created' | 'seen'> & { created: number; seen: number }
  >(AGENT_WRITES_SQL.list)
  const authoredAgentWrites = db.prepare<[], { note_id: string }>(AGENT_WRITES_SQL.authored)
  const seenAgentWrites = db.prepare(AGENT_WRITES_SQL.seen)
  const dropAgentWrites = db.prepare(AGENT_WRITES_SQL.purge)
  const syncPending = db.prepare<[{ after: string; limit: number }], SyncPending>(SYNC_SQL.pending)
  const syncPendingCount = db.prepare<[], { n: number }>(SYNC_SQL.pendingCount)
  const syncEntry = db.prepare<[{ id: string }], SyncEntry>(SYNC_SQL.entry)
  const syncPut = db.prepare(SYNC_SQL.put)
  const syncStates = db.prepare<[], { key: string; value: string }>(SYNC_SQL.state)
  const syncSetState = db.prepare(SYNC_SQL.setState)
  const syncReset = db.prepare(SYNC_SQL.reset)
  const syncNote = db.prepare<[{ id: string }], Row & { purged: number }>(SYNC_SQL.note)
  const getDrawings = db.prepare<
    [{ noteId: string }],
    { noteId: string; drawings: string; hlc: string }
  >(DRAWINGS_SQL.get)
  const putDrawings = db.prepare<[{ noteId: string; drawings: string; hlc: string }]>(
    DRAWINGS_SQL.put,
  )
  const dropDrawings = db.prepare<[{ noteId: string }]>(DRAWINGS_SQL.drop)
  const drawingsNote = db.prepare<[{ noteId: string }], { live: number }>(DRAWINGS_SQL.live)
  const drawingsOf = (noteId: string): NoteDrawingsRecord | null => {
    const row = getDrawings.get({ noteId })
    const drawings = row ? readDrawings(JSON.parse(row.drawings)) : null
    return row && drawings ? { noteId, drawings, hlc: row.hlc } : null
  }
  const syncNoteTags = db.prepare<
    [{ id: string }],
    Omit<NoteTagRecord, 'present'> & { present: number }
  >(SYNC_SQL.noteTags)
  const syncBook = db.prepare<[{ id: string }], BookRow>(SYNC_SQL.book)
  const syncTag = db.prepare<[{ id: string }], TagRow>(SYNC_SQL.tag)
  const syncSearch = db.prepare<[{ id: string }], SavedSearchRow>(SYNC_SQL.search)
  const syncFile = db.prepare<[{ id: string }], SyncFileMeta>(SYNC_SQL.file)
  const syncFileData = db.prepare<[{ id: string }], { data: Buffer }>(SYNC_SQL.fileData)
  const syncFilePut = db.prepare(SYNC_SQL.filePut)
  const syncFileDelete = db.prepare(SYNC_SQL.fileDelete)
  const putRevision = db.prepare(
    `INSERT INTO revisions (id, note_id, kind, at, ydoc, length, value, words)
     SELECT @id, @noteId, @kind, @at, @ydoc, @length, @value, @words
      WHERE EXISTS (SELECT 1 FROM notes WHERE id = @noteId AND purged_at IS NULL)
     ON CONFLICT (id) DO UPDATE SET
       at = excluded.at, ydoc = excluded.ydoc, length = excluded.length, value = excluded.value,
       words = excluded.words
     WHERE note_id = excluded.note_id AND kind = excluded.kind`,
  )
  const listRevisions = db.prepare<[{ noteId: string }], Omit<RevisionRow, 'ydoc'>>(
    REVISION_SQL.history,
  )
  const getRevision = db.prepare<[string], RevisionRow>('SELECT * FROM revisions WHERE id = ?')
  const deleteRevision = db.prepare('DELETE FROM revisions WHERE note_id = ? AND id = ?')
  const compactable = db.prepare<
    [{ from: number; to: number; after: string; limit: number }],
    CompactableVersion
  >(REVISION_SQL.compactable)
  const compactDrop = db.prepare<[{ id: string }]>(REVISION_SQL.compactDrop)
  const compactSwept = db.prepare<[{ at: number }]>(REVISION_SQL.compactSwept)
  const lastCompaction = db.prepare<[], { sweptAt: number }>(REVISION_SQL.lastCompaction)
  const activityNotes = db.prepare<[{ since: number }], ActivityNote>(ACTIVITY_SQL.notes)
  const activityRevisions = db.prepare<[{ since: number }], ActivityRevision>(
    ACTIVITY_SQL.revisions,
  )
  const noteActivity = db.prepare<[{ ids: string; since: number }], ActivityRevision>(
    ACTIVITY_SQL.noteRevisions,
  )
  const liveNote = db.prepare<[string], { live: number }>(
    'SELECT EXISTS (SELECT 1 FROM notes WHERE id = ? AND deleted_at IS NULL) AS live',
  )
  const insertFile = db.prepare(
    `INSERT INTO files (id, note_id, name, mime, size, data, created_at)
     VALUES (@id, @noteId, @name, @mime, @size, @data, @createdAt)`,
  )
  // Same statement as the Rust store (copy_files).
  const copyFile = db.prepare(
    `INSERT INTO files (id, note_id, name, mime, size, data, created_at)
     SELECT @to, @noteId, name, mime, size, data, @createdAt FROM files WHERE id = @from`,
  )
  // Same per-field last-writer-wins merge as the Rust store (storage/notes.rs).
  // A compare-and-set on the body, as the Rust store's put_note: written
  // only while the stored body is at the version the record is based on.
  const put = db.prepare(
    `INSERT INTO notes (id, title, title_hlc, body_md, ydoc, book_id, book_hlc,
                        status, status_hlc, pinned, pinned_hlc,
                        created_at, updated_at, deleted_at, deleted_hlc, body_version,
                        dates_hlc)
     VALUES (@id, @title, @titleHlc, @bodyMd, @ydoc, @bookId, @bookHlc,
             @status, @statusHlc, @pinned, @pinnedHlc,
             @createdAt, @updatedAt, @deletedAt, @deletedHlc, @bodyVersion + 1,
             @datesHlc)
     ON CONFLICT (id) DO UPDATE SET
       title = CASE WHEN excluded.title_hlc > title_hlc THEN excluded.title ELSE title END,
       title_hlc = MAX(excluded.title_hlc, title_hlc),
       book_id = CASE WHEN excluded.book_hlc > book_hlc THEN excluded.book_id ELSE book_id END,
       book_hlc = MAX(excluded.book_hlc, book_hlc),
       status = CASE WHEN excluded.status_hlc > status_hlc THEN excluded.status ELSE status END,
       status_hlc = MAX(excluded.status_hlc, status_hlc),
       pinned = CASE WHEN excluded.pinned_hlc > pinned_hlc THEN excluded.pinned ELSE pinned END,
       pinned_hlc = MAX(excluded.pinned_hlc, pinned_hlc),
       deleted_at = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                         THEN excluded.deleted_at ELSE deleted_at END,
       deleted_hlc = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                          THEN excluded.deleted_hlc ELSE deleted_hlc END,
       body_md = excluded.body_md, ydoc = excluded.ydoc,
       body_version = excluded.body_version,
       created_at = CASE WHEN excluded.dates_hlc > dates_hlc
                         THEN excluded.created_at ELSE created_at END,
       updated_at = CASE WHEN excluded.dates_hlc > dates_hlc
                         THEN excluded.updated_at ELSE MAX(excluded.updated_at, updated_at) END,
       dates_hlc = MAX(excluded.dates_hlc, dates_hlc)
     WHERE purged_at IS NULL AND body_version = @bodyVersion`,
  )
  // The Rust store's put_note_meta: put's merge and compare-and-set, the body left as stored.
  const putMeta = db.prepare(
    `UPDATE notes SET
       title = CASE WHEN @titleHlc > title_hlc THEN @title ELSE title END,
       title_hlc = MAX(@titleHlc, title_hlc),
       book_id = CASE WHEN @bookHlc > book_hlc THEN @bookId ELSE book_id END,
       book_hlc = MAX(@bookHlc, book_hlc),
       status = CASE WHEN @statusHlc > status_hlc THEN @status ELSE status END,
       status_hlc = MAX(@statusHlc, status_hlc),
       pinned = CASE WHEN @pinnedHlc > pinned_hlc THEN @pinned ELSE pinned END,
       pinned_hlc = MAX(@pinnedHlc, pinned_hlc),
       deleted_at = CASE WHEN COALESCE(@deletedHlc, '') > COALESCE(deleted_hlc, '')
                         THEN @deletedAt ELSE deleted_at END,
       deleted_hlc = CASE WHEN COALESCE(@deletedHlc, '') > COALESCE(deleted_hlc, '')
                          THEN @deletedHlc ELSE deleted_hlc END,
       body_version = @bodyVersion + 1,
       created_at = CASE WHEN @datesHlc > dates_hlc THEN @createdAt ELSE created_at END,
       updated_at = CASE WHEN @datesHlc > dates_hlc
                         THEN @updatedAt ELSE MAX(@updatedAt, updated_at) END,
       dates_hlc = MAX(@datesHlc, dates_hlc)
     WHERE id = @id AND purged_at IS NULL AND body_version = @bodyVersion`,
  )
  const purged = db.prepare<[string], { purged: number }>(
    'SELECT purged_at IS NOT NULL AS purged FROM notes WHERE id = ?',
  )
  const books = db.prepare<[], BookRow>('SELECT * FROM books WHERE deleted_at IS NULL')
  const liveBook = db.prepare<[string]>('SELECT 1 FROM books WHERE id = ? AND deleted_at IS NULL')
  const userVersion = db.prepare<[], { user_version: number }>('PRAGMA user_version')
  const tags = db.prepare<[], TagRow>('SELECT * FROM tags WHERE deleted_at IS NULL')
  const putTag = db.prepare(
    `INSERT INTO tags (id, name, name_hlc, created_at, updated_at, deleted_at, deleted_hlc,
                       color, color_hlc)
     VALUES (@id, @name, @nameHlc, @createdAt, @updatedAt, @deletedAt, @deletedHlc,
             @color, @colorHlc)
     ON CONFLICT (id) DO UPDATE SET
       name = CASE WHEN excluded.name_hlc > name_hlc THEN excluded.name ELSE name END,
       name_hlc = MAX(excluded.name_hlc, name_hlc),
       color = CASE WHEN excluded.color_hlc > color_hlc THEN excluded.color ELSE color END,
       color_hlc = MAX(excluded.color_hlc, color_hlc),
       deleted_at = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                         THEN excluded.deleted_at ELSE deleted_at END,
       deleted_hlc = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                          THEN excluded.deleted_hlc ELSE deleted_hlc END,
       created_at = MIN(excluded.created_at, created_at),
       updated_at = MAX(excluded.updated_at, updated_at)`,
  )
  // Same statements as the Rust store (list_saved_searches, put_saved_search).
  const savedSearches = db.prepare<[], SavedSearchRow>(
    'SELECT * FROM saved_searches WHERE deleted_at IS NULL ORDER BY sort_key, id',
  )
  const putSavedSearch = db.prepare(
    `INSERT INTO saved_searches (id, name, name_hlc, query, query_hlc, sort_key, sort_key_hlc,
                                 created_at, updated_at, deleted_at, deleted_hlc)
     VALUES (@id, @name, @nameHlc, @query, @queryHlc, @sortKey, @sortKeyHlc,
             @createdAt, @updatedAt, @deletedAt, @deletedHlc)
     ON CONFLICT (id) DO UPDATE SET
       name = CASE WHEN excluded.name_hlc > name_hlc THEN excluded.name ELSE name END,
       name_hlc = MAX(excluded.name_hlc, name_hlc),
       query = CASE WHEN excluded.query_hlc > query_hlc THEN excluded.query ELSE query END,
       query_hlc = MAX(excluded.query_hlc, query_hlc),
       sort_key = CASE WHEN excluded.sort_key_hlc > sort_key_hlc
                         OR (excluded.sort_key_hlc = sort_key_hlc AND excluded.sort_key > sort_key)
                       THEN excluded.sort_key ELSE sort_key END,
       sort_key_hlc = MAX(excluded.sort_key_hlc, sort_key_hlc),
       deleted_at = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                         THEN excluded.deleted_at ELSE deleted_at END,
       deleted_hlc = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                          THEN excluded.deleted_hlc ELSE deleted_hlc END,
       created_at = MIN(excluded.created_at, created_at),
       updated_at = MAX(excluded.updated_at, updated_at)`,
  )
  const putNoteTag = db.prepare(
    `INSERT INTO note_tags (note_id, tag_id, present, hlc) VALUES (@noteId, @tagId, @present, @hlc)
     ON CONFLICT (note_id, tag_id) DO UPDATE SET
       present = CASE WHEN excluded.hlc > hlc THEN excluded.present ELSE present END,
       hlc = MAX(excluded.hlc, hlc)`,
  )
  const getNoteTag = db.prepare<[string, string], NoteTagRow>(
    'SELECT note_id, tag_id, present, hlc FROM note_tags WHERE note_id = ? AND tag_id = ?',
  )
  const putBook = db.prepare(
    `INSERT INTO books (id, name, name_hlc, parent_id, parent_hlc, created_at, updated_at,
                        deleted_at, deleted_hlc, ai_access, ai_access_hlc, sort_key, sort_key_hlc,
                        icon, icon_color, icon_hlc)
     VALUES (@id, @name, @nameHlc, @parentId, @parentHlc, @createdAt, @updatedAt,
             @deletedAt, @deletedHlc, @aiAccess, @aiAccessHlc, @sortKey, @sortKeyHlc,
             @icon, @iconColor, @iconHlc)
     ON CONFLICT (id) DO UPDATE SET
       name = CASE WHEN excluded.name_hlc > name_hlc THEN excluded.name ELSE name END,
       name_hlc = MAX(excluded.name_hlc, name_hlc),
       parent_id = CASE WHEN excluded.parent_hlc > parent_hlc THEN excluded.parent_id ELSE parent_id END,
       parent_hlc = MAX(excluded.parent_hlc, parent_hlc),
       ai_access = CASE WHEN excluded.ai_access_hlc > ai_access_hlc
                        THEN excluded.ai_access ELSE ai_access END,
       ai_access_hlc = MAX(excluded.ai_access_hlc, ai_access_hlc),
       icon = CASE WHEN excluded.icon_hlc > icon_hlc THEN excluded.icon ELSE icon END,
       icon_color = CASE WHEN excluded.icon_hlc > icon_hlc THEN excluded.icon_color ELSE icon_color END,
       icon_hlc = MAX(excluded.icon_hlc, icon_hlc),
       -- Equal clocks (keys the core gave old notebooks on two devices):
       -- the greater key wins, so both sides end with the same one.
       sort_key = CASE WHEN excluded.sort_key_hlc > sort_key_hlc
                         OR (excluded.sort_key_hlc = sort_key_hlc AND excluded.sort_key > sort_key)
                       THEN excluded.sort_key ELSE sort_key END,
       sort_key_hlc = MAX(excluded.sort_key_hlc, sort_key_hlc),
       deleted_at = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                         THEN excluded.deleted_at ELSE deleted_at END,
       deleted_hlc = CASE WHEN COALESCE(excluded.deleted_hlc, '') > COALESCE(deleted_hlc, '')
                          THEN excluded.deleted_hlc ELSE deleted_hlc END,
       created_at = MIN(excluded.created_at, created_at),
       updated_at = MAX(excluded.updated_at, updated_at)`,
  )

  const nextStale = db.prepare<[], { rowid: number }>(
    'SELECT rowid FROM search_stale ORDER BY rowid LIMIT 1',
  )
  const catchUpStatements = CATCH_UP_SQL.map((sql) => db.prepare<[{ rowid: number }]>(sql))
  const catchUpNote = (rowid: number) => {
    for (const statement of catchUpStatements) statement.run({ rowid })
  }
  const catchUp = () => {
    for (let next = nextStale.get(); next; next = nextStale.get()) catchUpNote(next.rowid)
  }
  // The write lock only when a note is stale, as the Rust store's catch_up_search_index.
  const catchUpSearchIndex = () => {
    if (nextStale.get()) db.transaction(catchUp).immediate()
  }
  const rowidOf = db.prepare<[string], { rowid: number }>(
    'SELECT rowid FROM notes WHERE id = ? AND purged_at IS NULL',
  )

  /** Runs a search (see searchStatement). */
  const search = (query: NoteQuery, limit: number) => {
    if (query.text.some((t) => indexable(t.value))) catchUpSearchIndex()
    const { sql, params } = searchStatement(query, limit)
    return db.prepare<[Record<string, string | number>], SummaryRow>(sql).all(params)
  }
  // Bodies are read for the notes returned only, never for every match.
  const bodyOf = (id: string) => bodyMd.get(id)?.body_md ?? ''

  const purgeRows = (id: string, at: number, hlc: string, here: boolean) => {
    if (here && liveWithText.get(id)) throw new Error('E_NOTE_NOT_TRASHED')
    const rowid = rowidOf.get(id)?.rowid
    searchSecureDelete.run(1n)
    purge.run({ id, at, hlc })
    if (rowid !== undefined) catchUpNote(rowid)
    searchSecureDelete.run(0n)
    dropLinks.run(id)
    if (here) {
      catchUp()
      handOverFiles.run({ id, hlc })
      dropFiles.run(id)
    }
    dropNoteLinks.run(id)
    dropDrawings.run({ noteId: id })
    dropAgentWrites.run({ noteId: id })
    if (here) dropRevisions.run(id)
    return rowid !== undefined
  }

  const compactPurged = () => {
    searchSecureDelete.run(1n)
    db.prepare("INSERT INTO notes_fts (notes_fts) VALUES ('optimize')").run()
    searchSecureDelete.run(0n)
    db.prepare("DELETE FROM sync_state WHERE key = 'searchCompactionPending'").run()
  }
  const compactSyncPurges = () => {
    if (db.prepare("SELECT 1 FROM sync_state WHERE key = 'searchCompactionPending'").get()) {
      db.transaction(compactPurged).immediate()
    }
  }
  compactSyncPurges()

  const purgeWith = (
    ids: readonly string[],
    at: number,
    hlc: string,
    here: boolean,
    deferCompaction = false,
  ) =>
    db
      .transaction(() => {
        let changed = false
        for (const id of ids) changed = purgeRows(id, at, hlc, here) || changed
        if (changed) {
          if (deferCompaction) {
            syncSetState.run({ key: 'searchCompactionPending', value: '1' })
          } else compactPurged()
        }
      })
      .immediate()

  // One atomic run at a time: a second BEGIN inside the first would fail.
  let queue: Promise<unknown> = Promise.resolve()

  const adapter: SqliteAdapter = {
    db,
    close: () => db.close(),
    schemaVersion: () => userVersion.get()?.user_version ?? 0,
    catchUpSearchIndex,
    atomically<T>(work: () => Promise<T>): Promise<T> {
      const run = queue.then(async () => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const result = await work()
          db.exec('COMMIT')
          return result
        } catch (error) {
          if (db.inTransaction) db.exec('ROLLBACK')
          throw error
        }
      })
      queue = run.catch(() => undefined)
      return run
    },
    listNotes: async (page) =>
      list
        .all({ excludeBook: page?.excludeBookId ?? null, limit: page?.limit ?? -1 })
        .map(toSummary),
    getSummaries: async (ids) => summaries.all({ ids: JSON.stringify(ids) }).map(toSummary),
    async getNote(id, options) {
      const row = options?.trashed ? getAny.get(id) : get.get(id)
      return row ? toNote(row) : null
    },
    async openNote(id) {
      const row = get.get(id)
      if (!row) return null
      const { bodyMd: _, ...opened } = toNote(row)
      return opened
    },
    getBodies: async (ids) => bodyRows.all({ ids: JSON.stringify(ids) }),
    getHeads: async (ids) => headRows.all({ ids: JSON.stringify(ids), chars: MAX_HEAD_CHARS }),
    async putNote(note) {
      // What the app's note_put refuses, this refuses too.
      const links = noteLinks(note.bodyMd)
      checkNote(note, links)
      const { agentWrites, ...record } = note
      db.transaction(() => {
        const written = put.run({
          ...record,
          ydoc: Buffer.from(record.ydoc),
          pinned: record.pinned ? 1 : 0,
          datesHlc: record.datesHlc ?? '',
        }).changes
        if (written === 0) {
          // A purged note is left alone; any other has a body that moved on
          // from the version the write is based on.
          if (purged.get(note.id)?.purged === 0) throw new Error('E_NOTE_BODY_STALE')
          return
        }
        dropNoteLinks.run(note.id)
        for (const target of links) addNoteLink.run(note.id, target)
        if (agentWrites) replaceAgentWrites(note.id, agentWrites)
      }).immediate()
    },
    async putNoteMeta(note) {
      checkNoteMeta(note)
      const { agentWrites, ...record } = note
      db.transaction(() => {
        const written = putMeta.run({
          ...record,
          pinned: record.pinned ? 1 : 0,
          datesHlc: record.datesHlc ?? '',
        }).changes
        if (written === 0) {
          const stored = purged.get(note.id)
          if (!stored) throw new Error('E_NOTE_NOT_FOUND')
          if (stored.purged === 0) throw new Error('E_NOTE_BODY_STALE')
          return
        }
        if (agentWrites) replaceAgentWrites(note.id, agentWrites)
      }).immediate()
    },
    async searchNotes(query, limit) {
      const terms = excerptTerms(query)
      return search(query, limit).map((row) => {
        const excerpt = terms.length
          ? (bodyExcerpt(bodyOf(row.id), terms) ??
            bodyExcerpt(imageTextOf.get(row.id)?.text ?? '', terms))
          : undefined
        return excerpt === undefined ? toSummary(row) : { ...toSummary(row), excerpt }
      })
    },
    listBacklinks: async (id, excludeBook, limit) =>
      backlinks.all({ id, excludeBook, limit }).map(toSummary),
    async listLinkGraph(excludeBook, limit) {
      const links = linkGraph
        .all({ excludeBook, limit })
        .map((row) => [row.source_id, row.target_id] as [string, string])
      const ids = JSON.stringify([...new Set(links.flat())])
      const notes = graphNotes.all({ ids }).sort((a, b) => (a.id < b.id ? -1 : 1))
      return { notes, links }
    },
    searchNotesInBooks: async (query, bookIds, limit) =>
      bookIds.length === 0
        ? []
        : search(
            { ...query, sets: [...query.sets, { kind: 'book', ids: [...bookIds], negate: false }] },
            limit,
          ).map((row) => ({ ...toSummary(row), bodyMd: bodyOf(row.id) })),
    countNotesInBooks: async (bookIds) =>
      new Map(countInBooks.all(JSON.stringify(bookIds)).map((r) => [r.bookId, r.notes])),
    noteTags: async (noteId) => tagsOf.all(noteId),
    tagsInBooks: async (bookIds) => tagsInBooks.all(JSON.stringify(bookIds)),
    async putFile(meta, data) {
      const mime = checkUpload(meta, data)
      // The note's check and the file in one transaction, as the Rust store's.
      db.transaction(() => {
        if (!liveNote.get(meta.noteId)?.live) throw new Error('E_NOTE_NOT_FOUND')
        insertFile.run({
          ...meta,
          mime,
          size: data.length,
          data: Buffer.from(data),
          createdAt: Date.now(),
        })
      }).immediate()
    },
    async copyFiles(noteId, copies) {
      db.transaction(() => {
        if (!liveNote.get(noteId)?.live) throw new Error('E_NOTE_NOT_FOUND')
        const createdAt = Date.now()
        for (const { from, to } of copies) copyFile.run({ from, to, noteId, createdAt })
      }).immediate()
    },
    listTrash: async () => trash.all(),
    async purgeNote(id, at, hlc) {
      purgeWith([id], at, hlc, true)
    },
    async purgeNotes(ids, at, hlc) {
      if (ids.length > 0) purgeWith(ids, at, hlc, true)
    },
    async syncPending(after, limit) {
      return syncPending.all({ after, limit })
    },
    async syncPendingCount() {
      return syncPendingCount.get()?.n ?? 0
    },
    async syncRead(ids) {
      return ids.map((id): SyncLocal => {
        const note = syncNote.get({ id })
        const book = note ? undefined : syncBook.get({ id })
        const tag = note || book ? undefined : syncTag.get({ id })
        const file = note || book || tag ? undefined : syncFile.get({ id })
        const saved = note || book || tag || file ? undefined : syncSearch.get({ id })
        return {
          id,
          entry: syncEntry.get({ id }) ?? null,
          note: note
            ? {
                note: toNote(note),
                purged: note.purged === 1,
                tags: syncNoteTags.all({ id }).map((t) => ({
                  noteId: t.noteId,
                  tagId: t.tagId,
                  present: t.present === 1,
                  hlc: t.hlc,
                })),
                drawings: drawingsOf(id),
              }
            : null,
          book: book ? toBook(book, true) : null,
          tag: tag ? toTag(tag, true) : null,
          file: file ?? null,
          search: saved ? toSavedSearch(saved) : null,
        }
      })
    },
    async syncFileData(id) {
      const row = syncFileData.get({ id })
      return row ? new Uint8Array(row.data) : null
    },
    async syncFilePut(file, data) {
      syncFilePut.run({ ...file, data: Buffer.from(data) })
    },
    async syncFileDelete(id) {
      syncFileDelete.run({ id })
    },
    async syncPut(entry) {
      syncPut.run(entry)
    },
    async syncState() {
      return Object.fromEntries(syncStates.all().map((row) => [row.key, row.value]))
    },
    async syncSetState(key, value) {
      syncSetState.run({ key, value })
    },
    async syncReset() {
      syncReset.run()
    },
    async syncPurge(id, at, hlc, deferCompaction = false) {
      purgeWith([id], at, hlc, false, deferCompaction)
    },
    syncCompactPurges: async () => compactSyncPurges(),
    async putRevision(revision) {
      putRevision.run({
        ...revision,
        ydoc: revision.ydoc === null ? null : Buffer.from(revision.ydoc),
      })
    },
    listRevisions: async (noteId) =>
      listRevisions.all({ noteId }).map((row): RevisionSummary => ({
        id: row.id,
        noteId: row.note_id,
        kind: row.kind,
        at: row.at,
        length: row.length,
        value: row.value,
      })),
    async getRevision(id) {
      const row = getRevision.get(id)
      return row ? toRevision(row) : null
    },
    async deleteRevisions(noteId, ids) {
      db.transaction(() => {
        for (const id of ids) deleteRevision.run(noteId, id)
      }).immediate()
    },
    listCompactable: async (from, to, after, limit) => compactable.all({ from, to, after, limit }),
    async compactRevisions(ids, sweptAt) {
      db.transaction(() => {
        for (const id of ids) compactDrop.run({ id })
        if (sweptAt !== null) compactSwept.run({ at: sweptAt })
      }).immediate()
    },
    lastCompaction: async () => lastCompaction.get()?.sweptAt ?? null,
    listActivity: async (since): Promise<ActivityData> => ({
      notes: activityNotes.all({ since }),
      revisions: activityRevisions.all({ since }),
    }),
    async listNoteActivity(ids, since) {
      // As the Tauri command refuses.
      if (ids.length > MAX_BODY_IDS) throw new Error('E_NOTE_IDS_TOO_MANY')
      return noteActivity.all({ ids: JSON.stringify(ids), since })
    },
    listAgentWrites: async (limit) =>
      listAgentWrites.all({ limit }).map((row) => ({
        ...row,
        created: row.created === 1,
        seen: row.seen === 1,
      })),
    async authoredNotes() {
      return authoredAgentWrites.all().map((row) => row.note_id)
    },
    async markAgentWritesSeen(noteId, writeIds) {
      return seenAgentWrites.run({ noteId, ids: JSON.stringify(writeIds) }).changes
    },
    listBooks: async () => books.all().map((row) => toBook(row)),
    isLiveBook: async (id) => liveBook.get(id) !== undefined,
    async putBook(book) {
      refuseUnstampedDelete(book, 'E_BOOK_DELETE_INVALID')
      putBook.run({ ...book, aiAccess: book.aiAccess ? 1 : 0 })
    },
    seedWelcome: (seed) => writeWelcomeSeed(adapter, seed),
    async putBooks(records) {
      // As the Tauri command refuses.
      if (records.length === 0 || records.length > MAX_PUT_BOOKS)
        throw new Error('E_BOOKS_COUNT_INVALID')
      for (const book of records) refuseUnstampedDelete(book, 'E_BOOK_DELETE_INVALID')
      db.transaction(() => {
        for (const book of records) putBook.run({ ...book, aiAccess: book.aiAccess ? 1 : 0 })
      }).immediate()
    },
    listTags: async () => tags.all().map((row) => toTag(row)),
    async putTag(tag) {
      refuseUnstampedDelete(tag, 'E_TAG_DELETE_INVALID')
      putTag.run(tag)
    },
    async renameTag(tag, searches) {
      refuseUnstampedDelete(tag, 'E_TAG_DELETE_INVALID')
      for (const saved of searches) refuseUnstampedDelete(saved, 'E_SAVED_SEARCH_DELETE_INVALID')
      db.transaction(() => {
        putTag.run(tag)
        for (const saved of searches) putSavedSearch.run(saved)
      })()
    },
    listSavedSearches: async () => savedSearches.all().map(toSavedSearch),
    async putSavedSearch(record) {
      refuseUnstampedDelete(record, 'E_SAVED_SEARCH_DELETE_INVALID')
      putSavedSearch.run(record)
    },
    async putNoteTag(link) {
      putNoteTag.run({ ...link, present: link.present ? 1 : 0 })
    },
    async getNoteDrawings(noteId) {
      return drawingsOf(noteId)
    },
    async putNoteDrawings({ noteId, drawings, hlc }) {
      if (!isHlcText(hlc) || !checkDrawings(drawings)) throw new Error('E_NOTE_DRAWINGS_INVALID')
      db.transaction(() => {
        if (!drawingsNote.get({ noteId })) throw new Error('E_NOTE_NOT_FOUND')
        putDrawings.run({ noteId, drawings: JSON.stringify(drawings), hlc })
      }).immediate()
    },
    async getNoteTag(noteId, tagId) {
      const row = getNoteTag.get(noteId, tagId)
      return row
        ? { noteId: row.note_id, tagId: row.tag_id, present: row.present === 1, hlc: row.hlc }
        : null
    },
  }
  return adapter
}
