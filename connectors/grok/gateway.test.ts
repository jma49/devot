import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { expect, test } from 'vitest'
import { tempDir } from '../../tests/support/temp-dirs'
import { gateway } from './gateway.js'
import { toolValue } from './devot.js'

test('only browser-bound Mac consent can issue a scoped, refreshable and revocable grant', async (t) => {
  const db = new Database(join(tempDir('devot-gateway-'), 'grants.sqlite'))
  const redirect = 'https://bot.example/callback'
  const listener = gateway({ db, origin: 'https://localhost', redirect }).listen(0, '127.0.0.1')
  await once(listener, 'listening')
  t.onTestFinished(async () => {
    await new Promise((resolve) => listener.close(resolve))
    db.close()
  })
  const base = `http://127.0.0.1:${listener.address().port}`
  const post = (path: string, data: Record<string, string>, form = false) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: form ? new URLSearchParams(data) : JSON.stringify(data),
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
  const authorize = async () => {
    const page = await fetch(`${base}/authorize?${query}`)
    expect(page.status).toBe(200)
    const ticket = (await page.text()).match(/devot:\/\/grok\/([\w-]+)/)![1]!
    const cookie = page.headers.get('set-cookie')!.split(';')[0]!
    const approval = await (await post('/device/approve', { ticket })).json()
    const finish = `${base}/finish/${approval.finish}`
    expect((await fetch(finish, { redirect: 'manual' })).status).toBe(403)
    const callback = await fetch(finish, { headers: { cookie }, redirect: 'manual' })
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
    return { tokens, approval }
  }
  const { tokens, approval } = await authorize()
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
      requestInit: { headers: { Authorization: 'Bearer ' + rotated.access_token } },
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
  expect((await capture()).isError).toBe(true)
  const device = approval.device
  const poll = await post('/device/poll', { device })
  const saved = capture()
  const { job, markdown } = await poll.json()
  const duplicate = capture()
  expect(markdown).toContain('https://example.org/a')
  expect((await post('/device/receipt', { device, job: 'other' })).status).toBe(409)
  expect((await post('/device/receipt', { device: rotated.access_token, job })).status).toBe(401)
  expect(
    (
      await post('/device/receipt', {
        device: other.approval.device,
        job,
        id: 'wrong',
        status: 'saved',
      })
    ).status,
  ).toBe(409)
  const id = '019b0000-0000-7000-8000-000000000001'
  expect((await post('/device/receipt', { device, job, id, status: 'saved' })).status).toBe(200)
  expect(toolValue(await saved)).toEqual({ id, status: 'saved' })
  expect(toolValue(await duplicate)).toEqual({ id, status: 'already_collected' })
  expect((await post('/device/revoke', { device: approval.device })).status).toBe(200)
  expect(
    (await post('/token', { ...refresh, refresh_token: rotated.refresh_token }, true)).status,
  ).not.toBe(200)
  expect((await post('/device/poll', { device: approval.device })).status).toBe(401)
  await expect(mcp.listTools()).rejects.toThrow(/invalid_token/)
  await mcp.close()
  const secondRefresh = { ...refresh, refresh_token: other.tokens.refresh_token }
  expect((await post('/token', secondRefresh, true)).status).toBe(200)
  expect((await post('/token', secondRefresh, true)).status).toBe(400)
  expect((await post('/device/check', { device: other.approval.device })).status).toBe(401)
})
