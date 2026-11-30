import { createHash } from 'node:crypto'
import { z } from 'zod'
import { cleanUrl } from '../../src/core/cleanUrl.ts'

const webUrl = z.url({ protocol: /^https?$/ }).max(4096)
const line = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .regex(/^[^\r\n]+$/)
export const articleSchema = {
  title: line,
  url: webUrl.describe('Original article URL, or the X post URL for a standalone post'),
  postUrl: webUrl.describe('X post where you found the article'),
  author: line.optional(),
  community: line.optional(),
  published: line.optional(),
  summary: z.string().trim().min(1).max(16000),
  relevance: z.string().trim().min(1).max(2000).describe('Why this matches the reading interests'),
  coverage: z
    .enum(['article', 'post_only'])
    .describe('Use post_only if only the discovery post was read'),
}

export function articleBody(article, source, key) {
  return [
    article.coverage === 'post_only'
      ? 'Summary of the X post (article unavailable)'
      : 'Article summary',
    article.summary,
    'Why this is worth reading\n' + article.relevance,
    [
      'Original: ' + source,
      'Discovered on X: ' + article.postUrl,
      article.author && 'Author: ' + article.author,
      article.community && 'Community: ' + article.community,
      article.published && 'Published: ' + article.published,
      'Collected: ' + new Date().toISOString(),
    ]
      .filter(Boolean)
      .join('\n'),
    '<!-- devot-capture ' + key + ' -->',
  ].join('\n\n')
}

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

export function canonicalSource(value) {
  const url = new URL(value)
  url.hash = ''
  if (
    /^(?:(?:www|mobile)\.)?(?:twitter|x)\.com$/.test(url.hostname) &&
    /^\/(?:\w+|i\/web)\/status\/\d+\/?$/.test(url.pathname)
  ) {
    url.hostname = 'x.com'
    url.pathname = url.pathname.replace(/\/$/, '')
    url.protocol = 'https:'
    url.search = ''
  }
  return cleanUrl(url)
}
