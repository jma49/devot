import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { expect, test } from 'vitest'
import { tempDir } from '../../tests/support/temp-dirs'
import { gateway } from './gateway.js'
import { open, sealKeys } from './seal.js'
import { toolValue } from './devot.js'

test('only browser-bound Mac consent can issue a scoped, refreshable and revocable grant', async (t) => {
  const db = new Database(join(tempDir('devot-gateway-'), 'grants.sqlite'))
  const redirect = 'https://bot.example/callback'
  const listener = gateway({
    db,
    origin: 'https://localhost',
    redirect,
  }).listen(0, '127.0.0.1')
  await once(listener, 'listening')
  t.onTestFinished(async () => {
    await new Promise((resolve) => listener.close(resolve))
    db.close()
  })
  const base = `http://127.0.0.1:${listener.address().port}`
  const post = (path: string, data: Record<string, string | string[]>, form = false) =>
    fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
      },
      body: form ? new URLSearchParams(data as Record<string, string>) : JSON.stringify(data),
    })
  const verifier = 'a'.repeat(48)
  const query = new URLSearchParams({
    client_id: 'grok-bot',
    response_type: 'code',
    redirect_uri: redirect,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: 'original',
  })
  const authorize = async (keys = sealKeys()) => {
    const page = await fetch(`${base}/authorize?${query}`)
    expect(page.status).toBe(200)
    const ticket = (await page.text()).match(/devot:\/\/grok\/([\w-]+)/)![1]!
    const cookie = page.headers.get('set-cookie')!.split(';')[0]!
    expect((await post('/device/approve', { ticket, key: 'short' })).status).toBe(400)
    expect((await post('/device/approve', { ticket, key: 'A'.repeat(43) })).status).toBe(400)
    const approval = await (await post('/device/approve', { ticket, key: keys.public })).json()
    const finish = `${base}/finish/${approval.finish}`
    expect((await fetch(finish, { redirect: 'manual' })).status).toBe(403)
    const callback = await fetch(finish, {
      headers: { cookie },
      redirect: 'manual',
    })
    const url = new URL(callback.headers.get('location')!)
    expect(url.origin + url.pathname).toBe(redirect)
    expect(url.searchParams.get('state')).toBe('original')
    const exchange = {
      client_id: 'grok-bot',
      grant_type: 'authorization_code',
      redirect_uri: redirect,
      code: url.searchParams.get('code')!,
      code_verifier: verifier,
    }
    expect(
      (await post('/token', { ...exchange, code_verifier: 'b'.repeat(48) }, true)).status,
    ).not.toBe(200)
    const tokens = await (await post('/token', exchange, true)).json()
    expect(tokens.scope).toBe('article:save')
    expect((await post('/token', exchange, true)).status).not.toBe(200)
    return { tokens, approval, keys }
  }
  const { tokens, approval, keys } = await authorize()
  const other = await authorize()
  const refresh = {
    client_id: 'grok-bot',
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
  }
  const rotated = await (await post('/token', refresh, true)).json()
  expect(rotated.refresh_token).not.toBe(tokens.refresh_token)
  const mcp = new Client({ name: 'review', version: '1' })
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: {
        headers: { Authorization: 'Bearer ' + rotated.access_token },
      },
    }),
  )
  const capture = () =>
    mcp.callTool({
      name: 'save_article',
      arguments: {
        title: 'A post',
        url: 'https://example.org/a',
        postUrl: 'https://x.com/post/status/1',
        summary: 'Overview',
        relevance: 'Interest',
        coverage: 'post_only',
      },
    })
  expect((await mcp.listTools()).tools.map((tool) => tool.name)).toEqual(['save_article'])
  const device = approval.device
  const pull = async (who = device) => (await post('/device/pull', { device: who })).json()
  expect(await pull()).toEqual({ jobs: [], waiting: 0 })
  expect(toolValue(await capture())).toEqual({ status: 'queued' })
  expect(toolValue(await capture())).toEqual({ status: 'queued' })
  const { jobs, waiting } = await pull()
  expect(waiting).toBe(1)
  expect(jobs).toHaveLength(1)
  const stored = db.prepare('SELECT sealed FROM inbox').all() as {
    sealed: string
  }[]
  expect(stored.map((row) => row.sealed)).toEqual([jobs[0].sealed])
  expect(stored[0]!.sealed).not.toContain('example.org')
  const article = JSON.parse(open(keys.secret, jobs[0].sealed))
  expect(article.markdown).toContain('https://example.org/a')
  expect(article.key).toMatch(/^[0-9a-f]{64}$/)
  expect(() => open(other.keys.secret, jobs[0].sealed)).toThrow('E_SEAL_OPEN')
  expect(await pull(other.approval.device)).toEqual({ jobs: [], waiting: 0 })
  await post('/device/ack', {
    device: other.approval.device,
    jobs: [jobs[0].job],
  })
  expect((await pull()).waiting).toBe(1)
  expect((await post('/device/ack', { device, jobs: 'all' })).status).toBe(400)
  expect((await post('/device/ack', { device, jobs: [jobs[0].job] })).status).toBe(200)
  expect(await pull()).toEqual({ jobs: [], waiting: 0 })
  const queue = db.prepare('INSERT INTO inbox VALUES (?,?,?,?,?)')
  const owner = createHash('sha256').update(device).digest('hex')
  for (const n of [1, 2, 3])
    queue.run(String(n).repeat(43), owner, String(n), 'x'.repeat(150_000), Date.now() + 60_000)
  const large = await pull()
  expect(large.jobs.map((job: { job: string }) => job.job)).toEqual(['1'.repeat(43)])
  expect(large.waiting).toBe(3)
  db.prepare('DELETE FROM inbox').run()
  expect(toolValue(await capture())).toEqual({ status: 'queued' })
  expect((await pull()).waiting).toBe(1)
  expect((await post('/device/revoke', { device: approval.device })).status).toBe(200)
  expect(
    (await post('/token', { ...refresh, refresh_token: rotated.refresh_token }, true)).status,
  ).not.toBe(200)
  expect((await post('/device/pull', { device: approval.device })).status).toBe(401)
  expect(db.prepare('SELECT count(*) AS n FROM inbox').get()).toEqual({ n: 0 })
  await expect(mcp.listTools()).rejects.toThrow(/invalid_token/)
  await mcp.close()
  const secondRefresh = {
    ...refresh,
    refresh_token: other.tokens.refresh_token,
  }
  expect((await post('/token', secondRefresh, true)).status).toBe(200)
  expect((await post('/token', secondRefresh, true)).status).toBe(400)
  expect((await post('/device/check', { device: other.approval.device })).status).toBe(401)
})

test('a gateway database from before sealing drops its grants, and expired articles go at start', () => {
  const db = new Database(join(tempDir('devot-gateway-'), 'grants.sqlite'))
  try {
    db.exec(
      'CREATE TABLE grants (device TEXT PRIMARY KEY, access TEXT UNIQUE, refresh TEXT UNIQUE, expires INTEGER NOT NULL, until INTEGER NOT NULL) STRICT',
    )
    db.prepare('INSERT INTO grants VALUES (?,?,?,?,?)').run('old', 'a', 'r', 0, Date.now() + 60_000)
    const config = {
      db,
      origin: 'https://localhost',
      redirect: 'https://bot.example/callback',
    }
    gateway(config)
    expect(db.prepare('SELECT count(*) AS n FROM grants').get()).toEqual({
      n: 0,
    })
    const { public: key } = sealKeys()
    db.prepare('INSERT INTO grants VALUES (?,?,?,?,?,?)').run(
      'd',
      'a',
      'r',
      0,
      Date.now() + 60_000,
      key,
    )
    db.prepare('INSERT INTO inbox VALUES (?,?,?,?,?)').run('j', 'd', 'm', 's', Date.now() - 1)
    gateway(config)
    expect(db.prepare('SELECT count(*) AS n FROM grants').get()).toEqual({
      n: 1,
    })
    expect(db.prepare('SELECT count(*) AS n FROM inbox').get()).toEqual({
      n: 0,
    })
  } finally {
    db.close()
  }
})
