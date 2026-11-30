import assert from 'node:assert/strict'
import { expect, test } from 'vitest'
import { join } from 'node:path'
import { tempDir } from '../../tests/support/temp-dirs'
import DatabaseSync from 'better-sqlite3'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { startServer } from './server.js'
import { canonicalSource } from './article.js'
import { readingInbox, recoverMissing } from './inbox.js'
import { toolValue } from './devot.js'

const book = '019b0000-0000-7000-8000-000000000001'
test('X status aliases share an identity without changing other article paths', () => {
  expect(canonicalSource('https://twitter.com/a/status/123/?s=20')).toBe(
    'https://x.com/a/status/123',
  )
  expect(canonicalSource('https://example.org/article/')).toBe('https://example.org/article/')
})
const article = {
  title: 'Local-first software',
  url: 'https://example.org/article?page=1&utm_source=x',
  postUrl: 'https://x.com/a/status/123',
  summary: 'A reader can keep working offline.',
  relevance: 'Offline editing is a reader interest.',
  coverage: 'article',
}

test('remote MCP only offers capture, and retries keep one receipt and the original note', async (t) => {
  const db = new DatabaseSync(join(tempDir('devot-grok-'), 'receipts.sqlite'))
  const notes: { markdown: string }[] = []
  const call = async (name: string, args: { notebook: string; markdown: string }) => {
    if (name === 'list_notebooks') return { notebooks: [{ id: book }] }
    assert.equal(name, 'create_note')
    assert.equal(args.notebook, book)
    notes.push(args)
    return { id: 'note-1' }
  }
  const listener = await startServer({
    token: 'test-token',
    capture: readingInbox(db, book, call),
    port: 0,
  })
  const url = new URL('http://127.0.0.1:' + listener.address().port + '/mcp')
  const client = new Client({ name: 'test', version: '1' })
  t.onTestFinished(async () => {
    await client.close()
    await new Promise((resolve) => listener.close(resolve))
    db.close()
  })
  assert.equal((await fetch(url, { method: 'POST' })).status, 401)
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: 'Bearer test-token' } },
    }),
  )
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name),
    ['save_article'],
  )
  const save = (args: typeof article) => client.callTool({ name: 'save_article', arguments: args })
  const results = await Promise.all([
    save(article),
    save({ ...article, url: 'https://example.org/article?page=1' }),
  ])
  assert.deepEqual(results.map((r) => toolValue(r).status).sort(), ['already_collected', 'saved'])
  expect(notes).toHaveLength(1)
  assert.ok(notes[0]?.markdown.includes(article.postUrl))
  assert.ok(notes[0]?.markdown.includes(article.relevance))
  assert.equal((await save({ ...article, url: 'file:///etc/passwd' })).isError, true)
})

test('an interrupted reply reconciles the committed note without replaying the write', async (t) => {
  const db = new DatabaseSync(join(tempDir('devot-grok-'), 'receipts.sqlite'))
  t.onTestFinished(() => void db.close())
  let writes = 0
  let markdown = ''
  let permitted = true
  const call = async (name: string, args: { query: string; markdown: string }) => {
    if (name === 'list_notebooks') return { notebooks: permitted ? [{ id: book }] : [] }
    if (name === 'search_notes') {
      const marker = args.query.split(' ').at(-1)
      assert.ok(marker && markdown.includes(marker))
      return { results: [{ id: 'recovered' }] }
    }
    assert.equal(name, 'create_note')
    writes++
    markdown = args.markdown
    throw new Error('E_MCP_CONNECTION_LOST')
  }
  await assert.rejects(readingInbox(db, book, call)(article), /CONNECTION_LOST/)
  const retry = readingInbox(db, book, call)
  assert.deepEqual(await retry(article), { status: 'already_collected', id: 'recovered' })
  permitted = false
  await assert.rejects(retry(article), /BOOK_NOT_FOUND/)
  expect(writes).toBe(1)
})

test('an unreachable Devot can be retried without a reservation', async (t) => {
  const db = new DatabaseSync(join(tempDir('devot-grok-'), 'receipts.sqlite'))
  t.onTestFinished(() => void db.close())
  let writable = false
  const save = readingInbox(db, book, async (name: string) => {
    if (name === 'list_notebooks') return { notebooks: [{ id: book }] }
    assert.equal(name, 'create_note')
    if (!writable) throw new Error('E_MCP_NOT_READY: Nothing was sent.')
    return { id: 'written' }
  })
  await assert.rejects(save(article), /MCP_NOT_READY/)
  writable = true
  expect(await save(article)).toEqual({ status: 'saved', id: 'written' })
})

test('only the owner can release an ambiguous missing pilot delivery', async (t) => {
  const db = new DatabaseSync(join(tempDir('devot-grok-'), 'receipts.sqlite'))
  t.onTestFinished(() => void db.close())
  let writes = 0,
    matches = 0
  const call = async (name: string) => {
    if (name === 'list_notebooks') return { notebooks: [{ id: book }] }
    if (name === 'search_notes')
      return { results: Array.from({ length: matches }, () => ({ id: 'found' })) }
    if (++writes === 1) throw new Error('E_MCP_CONNECTION_LOST')
    return { id: 'new' }
  }
  const save = readingInbox(db, book, call)
  await assert.rejects(save(article), /CONNECTION_LOST/)
  await assert.rejects(save(article), /UNCONFIRMED/)
  assert.equal(await recoverMissing(db, book, article.url, call, () => false), false)
  matches = 2
  assert.equal(await recoverMissing(db, book, article.url, call, () => true), false)
  matches = 0
  assert.equal(await recoverMissing(db, book, article.url, call, () => true), true)
  assert.deepEqual(await save(article), { status: 'saved', id: 'new' })
  await assert.rejects(
    recoverMissing(db, book, article.url, call, () => true),
    /No unconfirmed/,
  )
  expect(writes).toBe(2)
})

test('X share links match the post after a relaunch and a notebook rename', async (t) => {
  const file = join(tempDir('devot-grok-post-'), 'receipts.sqlite')
  const first = new DatabaseSync(file)
  let writes = 0
  const call = async (name: string) => {
    if (name === 'list_notebooks') return { notebooks: [{ id: book, name: 'Renamed' }] }
    writes++
    return { id: 'collected' }
  }
  try {
    await readingInbox(
      first,
      book,
      call,
    )({ ...article, url: 'https://twitter.com/a/status/123?s=20' })
  } finally {
    first.close()
  }
  const reopened = new DatabaseSync(file)
  t.onTestFinished(() => void reopened.close())
  const receipt = await readingInbox(
    reopened,
    book,
    call,
  )({ ...article, url: 'https://x.com/a/status/123' })
  assert.equal(receipt.status, 'already_collected')
  expect(writes).toBe(1)
})
