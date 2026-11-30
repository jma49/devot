import { createHash } from 'node:crypto'
import { articleBody, canonicalSource } from './article.js'

function captureKey(notebook, source) {
  return createHash('sha256')
    .update(JSON.stringify([notebook, source]))
    .digest('hex')
}

export async function recoverMissing(db, notebook, url, call, confirm) {
  const key = captureKey(notebook, canonicalSource(url))
  if (!db.prepare('SELECT 1 FROM receipts WHERE key=? AND note IS NULL').get(key))
    throw new Error('No unconfirmed delivery for this URL and notebook.')
  const { notebooks } = await call('list_notebooks', {})
  if (!notebooks.some((book) => book.id === notebook)) throw new Error('E_BOOK_NOT_FOUND')
  const { results } = await call('search_notes', { query: 'bookId:' + notebook + ' ' + key })
  if (results.length !== 0 || !(await confirm())) return false
  return db.prepare('DELETE FROM receipts WHERE key=? AND note IS NULL').run(key).changes === 1
}

export function readingInbox(db, notebook, call) {
  db.exec('CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, note TEXT) STRICT')
  const pending = new Map()
  async function save(article, source, key) {
    const { notebooks } = await call('list_notebooks', {})
    if (!notebooks.some((book) => book.id === notebook))
      throw new Error('E_BOOK_NOT_FOUND: Allow AI access to the selected notebook in Devot.')
    const receipt = db.prepare('SELECT note FROM receipts WHERE key = ?').get(key)
    if (receipt?.note) return { status: 'already_collected', id: receipt.note }
    const record = (id) => db.prepare('UPDATE receipts SET note = ? WHERE key = ?').run(id, key)
    if (receipt) {
      // The Mac may have committed before the connection was lost. Never recreate a moved note.
      const { results } = await call('search_notes', { query: 'bookId:' + notebook + ' ' + key })
      if (results.length !== 1)
        throw new Error(
          'E_CAPTURE_UNCONFIRMED: No unique receipt. Ask the local owner to check Devot; if the note is absent, use the pilot recovery procedure.',
        )
      record(results[0].id)
      return { status: 'already_collected', id: results[0].id }
    }
    db.prepare('INSERT INTO receipts (key) VALUES (?)').run(key)
    let created
    try {
      created = await call('create_note', {
        notebook,
        notebookMatch: 'id',
        title: article.title,
        markdown: articleBody(article, source, key),
      })
    } catch (error) {
      // These refusals precede any write. An ambiguous transport failure keeps the reservation.
      if (
        /^E_(HTTP_READ_ONLY|LICENCE_REQUIRED|BOOK_NOT_FOUND|MCP_ACCESS_OFF|HTTP_RATE_LIMITED|MCP_BACKGROUND_START_OFF|MCP_NOT_READY|MCP_START_TIMEOUT|APP_QUITTING)\b/.test(
          error.message,
        )
      ) {
        db.prepare('DELETE FROM receipts WHERE key = ?').run(key)
      }
      throw error
    }
    record(created.id)
    return { status: 'saved', id: created.id }
  }
  return async (article) => {
    const source = canonicalSource(article.url)
    const key = captureKey(notebook, source)
    const previous = pending.get(key)
    if (previous) return { status: 'already_collected', id: (await previous).id }
    const work = save(article, source, key)
    pending.set(key, work)
    try {
      return await work
    } finally {
      pending.delete(key)
    }
  }
}
