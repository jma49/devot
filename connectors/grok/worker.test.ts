import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { toolValue } from './devot.js'
import { open, sealKeys } from './seal.js'

// The bundled Worker in workerd through Miniflare, from the same entry, settings and migrations as
// wrangler.toml, with D1 in memory: nothing is deployed.

const here = new URL('.', import.meta.url).pathname
const wrangler = readFileSync(here + 'wrangler.toml', 'utf8')
const setting = (key: string) => new RegExp(`^${key} = "([^"]*)"$`, 'm').exec(wrangler)?.[1]
const redirect = 'https://bot.example/callback'
let mf: Miniflare
let base = ''
let db: Awaited<ReturnType<Miniflare['getD1Database']>>

beforeAll(async () => {
  const bundle = await build({
    entryPoints: [here + setting('main')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2023',
    mainFields: ['module', 'main'],
    write: false,
    loader: { '.woff2': 'binary' },
    logLevel: 'silent',
  })
  mf = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0]?.text ?? '',
    compatibilityDate: setting('compatibility_date') ?? '',
    d1Databases: ['DB'],
    bindings: { ORIGIN: 'https://localhost', GROK_REDIRECT_URIS: redirect },
    ratelimits: {
      AUTHORIZE_PER_ADDRESS: { namespace_id: '40883', simple: { limit: 1000, period: 60 } },
    },
    host: '127.0.0.1',
    port: 0,
  })
  base = (await mf.ready).toString().replace(/\/$/, '')
  db = await mf.getD1Database('DB')
  const migration = readFileSync(here + 'migrations/0001_inbox.sql', 'utf8')
  for (const statement of migration.replace(/^--.*$/gm, '').split(';'))
    if (statement.trim()) await db.prepare(statement).run()
}, 60_000)

afterAll(() => mf?.dispose())

const refreshing = (token: string) => ({
  client_id: 'grok-bot',
  grant_type: 'refresh_token',
  refresh_token: token,
})

const post = (path: string, data: Record<string, string | string[]>, form = false) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: form ? new URLSearchParams(data as Record<string, string>) : JSON.stringify(data),
  })

test('serves the metadata an MCP client discovers', async () => {
  const resource = await (await fetch(base + '/.well-known/oauth-protected-resource/mcp')).json()
  expect(resource).toMatchObject({
    resource: 'https://localhost/mcp',
    authorization_servers: ['https://localhost'],
  })
  const server = await (await fetch(base + '/.well-known/oauth-authorization-server')).json()
  expect(server).toMatchObject({
    token_endpoint: 'https://localhost/token',
    code_challenge_methods_supported: ['S256'],
  })
  const denied = await fetch(base + '/mcp', { method: 'POST', body: '{}' })
  expect(denied.status).toBe(401)
  expect(denied.headers.get('WWW-Authenticate')).toContain('oauth-protected-resource/mcp')
  const unknown = await fetch(
    base + '/authorize?client_id=grok-bot&redirect_uri=https://evil.example/cb',
  )
  expect(unknown.status).toBe(400)
  const notice = await unknown.text()
  expect(notice).toContain(
    '<p class="code">E_REDIRECT</p><pre class="key">https://evil.example/cb</pre>',
  )
  expect(notice).toContain('<link rel="stylesheet" href="/assets/grok.css">')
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
async function consent() {
  const keys = await sealKeys()
  const page = await fetch(`${base}/authorize?${query}`)
  expect(page.status).toBe(200)
  const ticket = (await page.text()).match(/devot:\/\/grok\/([\w-]+)/)![1]!
  const cookie = page.headers.get('set-cookie')!.split(';')[0]!
  const started = await db
    .prepare('SELECT deadline FROM pending WHERE key=?')
    .bind(createHash('sha256').update(ticket).digest('hex'))
    .first<{ deadline: number }>()
  expect((await post('/device/approve', { ticket, key: 'short' })).status).toBe(400)
  expect((await post('/device/approve', { ticket, key: 'A'.repeat(43) })).status).toBe(400)
  const approval = await (await post('/device/approve', { ticket, key: keys.public })).json()
  const finish = `${base}/finish/${approval.finish}`
  const stale = await fetch(finish, { redirect: 'manual', headers: { 'Accept-Language': 'zh-CN' } })
  expect(stale.status).toBe(403)
  expect(await stale.text()).toContain('<html lang="zh-Hans">')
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
  return { exchange, approval, keys, started: started!.deadline }
}

async function pair() {
  const { exchange, approval, keys } = await consent()
  expect(
    (await post('/token', { ...exchange, code_verifier: 'b'.repeat(48) }, true)).status,
  ).not.toBe(200)
  const tokens = await (await post('/token', exchange, true)).json()
  expect(tokens.scope).toBe('article:save')
  expect((await post('/token', exchange, true)).status).not.toBe(200)
  return { tokens, approval, keys }
}

test('pages are styled from same-origin assets the policy allows', async () => {
  const sheet = await fetch(base + '/assets/grok.css')
  expect(sheet.headers.get('content-type')).toBe('text/css; charset=utf-8')
  const css = await sheet.text()
  const fonts = [...css.matchAll(/url\('(\/assets\/[\w-]+\.woff2)'\)/g)].map((m) => m[1]!)
  expect(fonts).toHaveLength(2)
  for (const font of fonts) {
    const file = await fetch(base + font)
    expect(file.headers.get('content-type')).toBe('font/woff2')
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 4))).toBe('wOF2')
  }
  expect((await fetch(base + '/assets/missing.css')).status).toBe(404)
  const page = await fetch(`${base}/authorize?${query}`)
  const policy = page.headers.get('content-security-policy')
  expect(policy).toContain("style-src 'self'")
  expect(policy).toContain("font-src 'self'")
  const html = await page.text()
  expect(html).not.toMatch(/style=|<style|<script/)
  expect(html).toContain('<h1>Connect Grok Bot<em>to your Devot.</em></h1>')
  expect(html).toMatch(/<a class="cta" href="devot:\/\/grok\/[\w-]{43}">Open Devot<svg/)
  expect(html.match(/<li>/g)).toHaveLength(3)
})

test('only browser-bound Mac consent can issue a scoped, refreshable and revocable grant', async () => {
  const { tokens, approval, keys } = await pair()
  const other = await pair()
  const refresh = refreshing(tokens.refresh_token)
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
  const stored = (await db.prepare('SELECT sealed FROM inbox').all<{ sealed: string }>()).results
  expect(stored.map((row) => row.sealed)).toEqual([jobs[0].sealed])
  expect(stored[0]!.sealed).not.toContain('example.org')
  const article = JSON.parse(await open(keys.secret, jobs[0].sealed))
  expect(article.markdown).toContain('https://example.org/a')
  expect(article.key).toMatch(/^[0-9a-f]{64}$/)
  await expect(open(other.keys.secret, jobs[0].sealed)).rejects.toThrow('E_SEAL_OPEN')
  expect(await pull(other.approval.device)).toEqual({ jobs: [], waiting: 0 })
  await post('/device/ack', {
    device: other.approval.device,
    jobs: [jobs[0].job],
  })
  expect((await pull()).waiting).toBe(1)
  expect((await post('/device/ack', { device, jobs: 'all' })).status).toBe(400)
  expect((await post('/device/ack', { device, jobs: [jobs[0].job] })).status).toBe(200)
  expect(await pull()).toEqual({ jobs: [], waiting: 0 })
  const owner = createHash('sha256').update(device).digest('hex')
  for (const n of [1, 2, 3])
    await db
      .prepare('INSERT INTO inbox VALUES (?,?,?,?,?)')
      .bind(String(n).repeat(43), owner, String(n), 'x'.repeat(150_000), Date.now() + 60_000)
      .run()
  const large = await pull()
  expect(large.jobs.map((job: { job: string }) => job.job)).toEqual(['1'.repeat(43)])
  expect(large.waiting).toBe(3)
  await db.prepare('DELETE FROM inbox').run()
  expect(toolValue(await capture())).toEqual({ status: 'queued' })
  expect((await pull()).waiting).toBe(1)
  expect((await post('/device/revoke', { device: approval.device })).status).toBe(200)
  expect(
    (await post('/token', { ...refresh, refresh_token: rotated.refresh_token }, true)).status,
  ).not.toBe(200)
  expect((await post('/device/pull', { device: approval.device })).status).toBe(401)
  expect(await db.prepare('SELECT count(*) AS n FROM inbox').first()).toEqual({ n: 0 })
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

test('the hourly sweep deletes articles past their seven days and keeps the rest', async () => {
  const { public: key } = await sealKeys()
  await db
    .prepare('INSERT INTO grants VALUES (?,?,?,?,?,?)')
    .bind('swept', 'a', 'r', 0, Date.now() + 60_000, key)
    .run()
  for (const [job, until] of [
    ['j', Date.now() - 1],
    ['k', Date.now() + 60_000],
  ] as const)
    await db
      .prepare('INSERT INTO inbox VALUES (?,?,?,?,?)')
      .bind(job.repeat(43), 'swept', job, 's', until)
      .run()
  await (await mf.getWorker()).scheduled({ cron: '17 * * * *' })
  expect((await db.prepare('SELECT job FROM inbox').all<{ job: string }>()).results).toEqual([
    { job: 'k'.repeat(43) },
  ])
  await db.prepare("DELETE FROM grants WHERE device='swept'").run()
})

test('a pairing keeps the deadline it started with, and a revoke during it stops the grant', async () => {
  const { exchange, approval, started } = await consent()
  const owner = createHash('sha256').update(approval.device).digest('hex')
  const code = await db
    .prepare('SELECT deadline FROM pending WHERE device=? AND phase=?')
    .bind(owner, 'code')
    .first<{ deadline: number }>()
  expect(code?.deadline).toBe(started)
  expect((await post('/device/check', { device: approval.device })).status).toBe(202)
  expect((await post('/device/revoke', { device: approval.device })).status).toBe(200)
  expect((await post('/token', exchange, true)).status).toBe(400)
  expect((await post('/device/check', { device: approval.device })).status).toBe(401)
})

test('two refreshes racing on one token revoke the grant', async () => {
  const { tokens, approval } = await pair()
  const statuses = await Promise.all(
    [1, 2].map(async () => (await post('/token', refreshing(tokens.refresh_token), true)).status),
  )
  expect(statuses.toSorted()).toEqual([200, 400])
  expect((await post('/device/check', { device: approval.device })).status).toBe(401)
})

test('a body past the limit is refused as it streams, without a Content-Length', async () => {
  const { tokens } = await pair()
  const chunk = new Uint8Array(64 * 1024).fill(32)
  const stream = () =>
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(chunk)
        controller.close()
      },
    })
  const send = (path: string, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: stream(),
      duplex: 'half',
    } as RequestInit)
  expect((await send('/device/check')).status).toBe(413)
  const mcp = await send('/mcp', {
    Authorization: 'bearer ' + tokens.access_token,
    Accept: 'application/json, text/event-stream',
  })
  expect(mcp.status).toBe(413)
})

test('a Mac holds at most 200 waiting articles, even when captures race', async () => {
  const { tokens, approval } = await pair()
  const owner = createHash('sha256').update(approval.device).digest('hex')
  await db.batch(
    Array.from({ length: 199 }, (_, n) =>
      db
        .prepare('INSERT INTO inbox VALUES (?,?,?,?,?)')
        .bind(String(n).padStart(43, '0'), owner, String(n), 's', Date.now() + 60_000),
    ),
  )
  const mcp = new Client({ name: 'review', version: '1' })
  await mcp.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { Authorization: 'BEARER ' + tokens.access_token } },
    }),
  )
  const capture = (n: number) =>
    mcp.callTool({
      name: 'save_article',
      arguments: {
        title: 'A post',
        url: `https://example.org/${n}`,
        postUrl: 'https://x.com/post/status/1',
        summary: 'Overview',
        relevance: 'Interest',
        coverage: 'post_only',
      },
    })
  const results = await Promise.all([1, 2, 3].map(capture))
  expect(results.filter((result) => !result.isError)).toHaveLength(1)
  for (const refused of results.filter((result) => result.isError))
    expect(() => toolValue(refused)).toThrow('E_INBOX_FULL')
  expect(
    await db.prepare('SELECT count(*) AS n FROM inbox WHERE device=?').bind(owner).first(),
  ).toEqual({ n: 200 })
  await mcp.close()
})
