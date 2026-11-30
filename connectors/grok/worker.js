import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { articleBody, canonicalSource } from './article.js'
import { seal, usableSealKey } from './seal.js'
import { captureServer } from './tool.js'
import { messages } from '../../src/renderer/src/i18n/en/integrations.ts'
import { messages as translated } from '../../src/renderer/src/i18n/zh-Hans/integrations.ts'

const scope = 'article:save'
const client = 'grok-bot'
const minute = 60_000
const month = 30 * 24 * 60 * minute
const cookie = '__Host-devot-grok'
const pairing = 5 * minute
const pendingLimit = 1024
// Sealed articles wait this long for their Mac, and a Mac holds at most this many.
const kept = 7 * 24 * 60 * minute
const queueLimit = 200
const pullLimit = 20
// One pull stays well below the Mac's response cap (1 MiB); a larger article goes out alone.
const pullBytes = 256 * 1024
const bodyLimit = 256 * 1024
const securityHeaders = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
}

const secret = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}
async function hash(text) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  )
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
/** Hashes a value only when it has the shape of a secret this gateway issued. */
const digest = (s) => (typeof s === 'string' && /^[\w-]{43}$/.test(s) ? hash(s) : '')

class Refusal extends Error {
  constructor(status, code, oauth) {
    super(code)
    this.status = status
    this.oauth = oauth
  }
}
const oauthError = (error, description) => new Refusal(400, description, error)

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...securityHeaders, 'Content-Type': 'application/json', ...headers },
  })
}
const empty = (status, headers = {}) =>
  new Response(null, { status, headers: { ...securityHeaders, ...headers } })

function escapeHtml(text) {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
}

function config(env) {
  const issuer = new URL(env.ORIGIN ?? '')
  const redirects = (env.GROK_REDIRECT_URIS ?? '').split(/\s+/).filter(Boolean)
  const scheme = env.LINK_SCHEME ?? 'devot'
  if (
    issuer.protocol !== 'https:' ||
    issuer.origin !== env.ORIGIN ||
    redirects.some((uri) => new URL(uri).protocol !== 'https:') ||
    !['devot', 'devot-dev'].includes(scheme)
  )
    throw new Error('E_GATEWAY_CONFIG')
  return { origin: issuer.origin, resource: issuer.origin + '/mcp', redirects, scheme }
}

async function body(request, form) {
  const length = Number(request.headers.get('Content-Length') ?? 0)
  if (length > bodyLimit) throw new Refusal(413, 'E_GATEWAY_REQUEST')
  try {
    if (form) return Object.fromEntries(new URLSearchParams(await request.text()))
    return await request.json()
  } catch {
    throw new Refusal(400, 'E_GATEWAY_REQUEST')
  }
}

function inbox(db) {
  const now = () => Date.now()
  const one = (sql, ...args) =>
    db
      .prepare(sql)
      .bind(...args)
      .first()
  const run = (sql, ...args) =>
    db
      .prepare(sql)
      .bind(...args)
      .run()
  return {
    async remember(key, entry) {
      await run('DELETE FROM pending WHERE deadline<=?', now())
      const { n } = await one('SELECT count(*) AS n FROM pending')
      if (n >= pendingLimit) throw new Refusal(503, 'E_BUSY')
      await run(
        'INSERT INTO pending VALUES (?,?,?,?,?)',
        await hash(key),
        entry.phase,
        entry.device ?? null,
        JSON.stringify(entry),
        now() + pairing,
      )
    },
    /** Takes a pairing step once: a second use, or one past its deadline, finds nothing. */
    async take(key, phase) {
      const id = await digest(key)
      const row =
        id &&
        (await one(
          'DELETE FROM pending WHERE key=? AND phase=? AND deadline>? RETURNING entry',
          id,
          phase,
          now(),
        ))
      return row ? JSON.parse(row.entry) : null
    },
    async peek(key, phase) {
      const id = await digest(key)
      const row =
        id &&
        (await one(
          'SELECT entry FROM pending WHERE key=? AND phase=? AND deadline>?',
          id,
          phase,
          now(),
        ))
      return row ? JSON.parse(row.entry) : null
    },
    /** A new grant takes the Mac's sealing key; a refresh keeps the one it has. */
    async issue(device, sealKey, refreshed) {
      const access = secret(),
        refresh = secret(),
        at = now()
      const tokens = [await hash(access), await hash(refresh), at + 15 * minute, at + month]
      if (sealKey)
        await run('INSERT OR REPLACE INTO grants VALUES (?,?,?,?,?,?)', device, ...tokens, sealKey)
      else {
        const [used, updated] = await db.batch([
          db
            .prepare(
              'INSERT INTO used_refresh SELECT refresh,device,until FROM grants WHERE device=? AND refresh=? AND until>?',
            )
            .bind(device, refreshed, at),
          db
            .prepare(
              'UPDATE grants SET access=?,refresh=?,expires=?,until=? WHERE device=? AND refresh=? AND until>?',
            )
            .bind(...tokens, device, refreshed, at),
        ])
        if (updated.meta.changes !== 1 || used.meta.changes !== 1)
          throw oauthError('invalid_grant', 'E_REFRESH')
      }
      return {
        token_type: 'Bearer',
        access_token: access,
        refresh_token: refresh,
        scope,
        expires_in: 900,
      }
    },
    revoke: (device) => run('DELETE FROM grants WHERE device=?', device),
    one,
    run,
    now,
    async expire() {
      const at = now()
      await db.batch([
        db.prepare('DELETE FROM inbox WHERE until<=?').bind(at),
        db.prepare('DELETE FROM pending WHERE deadline<=?').bind(at),
        db.prepare('DELETE FROM used_refresh WHERE until<=?').bind(at),
        db.prepare('DELETE FROM grants WHERE until<=?').bind(at),
      ])
    },
  }
}

const metadata = ({ origin, resource }) => ({
  resource: {
    resource,
    authorization_servers: [origin],
    scopes_supported: [scope],
    bearer_methods_supported: ['header'],
    resource_name: 'Devot Reading Inbox',
  },
  server: {
    issuer: origin,
    authorization_endpoint: origin + '/authorize',
    token_endpoint: origin + '/token',
    revocation_endpoint: origin + '/revoke',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [scope],
  },
})

async function authorize(request, url, settings, store, env) {
  const params =
    request.method === 'POST' ? await body(request, true) : Object.fromEntries(url.searchParams)
  const redirect = params.redirect_uri
  if (params.client_id !== client) throw new Refusal(400, 'E_CLIENT')
  if (!settings.redirects.includes(redirect))
    // Shown so the publisher can register the callback Grok uses; a redirect URI is not a secret.
    return new Response(`E_REDIRECT: ${escapeHtml(String(redirect))}`, {
      status: 400,
      headers: { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' },
    })
  const back = (error) => {
    const target = new URL(redirect)
    target.searchParams.set('error', error)
    if (params.state) target.searchParams.set('state', params.state)
    return empty(302, { Location: target.href })
  }
  const scopes = (params.scope ?? '').split(' ').filter(Boolean)
  if (
    params.response_type !== 'code' ||
    params.code_challenge_method !== 'S256' ||
    !/^[\w-]{43}$/.test(params.code_challenge ?? '') ||
    scopes.some((s) => s !== scope) ||
    (params.resource && params.resource !== settings.resource)
  )
    return back('invalid_request')
  const address = request.headers.get('CF-Connecting-IP') ?? ''
  if (
    env.AUTHORIZE_PER_ADDRESS &&
    !(await env.AUTHORIZE_PER_ADDRESS.limit({ key: address })).success
  )
    return back('temporarily_unavailable')
  const ticket = secret(),
    browser = secret()
  await store.remember(ticket, {
    phase: 'requested',
    browser: await hash(browser),
    challenge: params.code_challenge,
    redirect,
    state: params.state ?? null,
  })
  const text = /^zh\b/i.test(request.headers.get('Accept-Language') ?? '') ? translated : messages
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Devot</title><h1>Devot</h1><p>${text['integrations.grokBrowserHint']}</p><a href="${settings.scheme}://grok/${ticket}">${text['integrations.grokOpen']}</a>`,
    {
      headers: {
        ...securityHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': `${cookie}=${browser}; Max-Age=300; Path=/; Secure; HttpOnly; SameSite=Lax`,
      },
    },
  )
}

async function token(request, settings, store) {
  const form = await body(request, true)
  if (form.client_id !== client) throw oauthError('invalid_client', 'E_CLIENT')
  if (form.resource && form.resource !== settings.resource)
    throw oauthError('invalid_target', 'E_RESOURCE')
  if (form.grant_type === 'authorization_code') {
    const row = await store.peek(form.code, 'code')
    if (
      !row ||
      form.redirect_uri !== row.redirect ||
      typeof form.code_verifier !== 'string' ||
      !(await challengeMatches(form.code_verifier, row.challenge)) ||
      !(await store.take(form.code, 'code'))
    )
      throw oauthError('invalid_grant', 'E_GRANT_INVALID')
    return json(await store.issue(row.device, row.seal))
  }
  if (form.grant_type === 'refresh_token') {
    if ((form.scope ?? '').split(' ').some((s) => s && s !== scope))
      throw oauthError('invalid_scope', 'E_REFRESH')
    const key = await digest(form.refresh_token)
    const row =
      key &&
      (await store.one('SELECT device FROM grants WHERE refresh=? AND until>?', key, store.now()))
    if (!row) {
      const replay =
        key &&
        (await store.one(
          'SELECT device FROM used_refresh WHERE token=? AND until>?',
          key,
          store.now(),
        ))
      if (replay) await store.revoke(replay.device)
      throw oauthError('invalid_grant', 'E_REFRESH')
    }
    return json(await store.issue(row.device, null, key))
  }
  throw oauthError('unsupported_grant_type', 'E_GRANT_INVALID')
}

async function challengeMatches(verifier, challenge) {
  if (!/^[\w.~-]{43,128}$/.test(verifier)) return false
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  )
  const encoded = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  return encoded === challenge
}

async function approve(request, store, env) {
  const address = request.headers.get('CF-Connecting-IP') ?? ''
  if (
    env.AUTHORIZE_PER_ADDRESS &&
    !(await env.AUTHORIZE_PER_ADDRESS.limit({ key: address })).success
  )
    return empty(429)
  const { ticket, key } = await body(request)
  const row = await store.peek(ticket, 'requested')
  if (!row) return empty(403)
  if (!(await usableSealKey(key))) return empty(400)
  if (!(await store.take(ticket, 'requested'))) return empty(403)
  const device = secret(),
    completion = secret()
  await store.remember(completion, {
    ...row,
    phase: 'approved',
    device: await hash(device),
    seal: key,
  })
  return json({ device, finish: completion })
}

async function finish(request, id, store) {
  const row = await store.peek(id, 'approved')
  if (!row) return empty(403)
  const browser = (request.headers.get('Cookie') ?? '')
    .split(/;\s*/)
    .find((s) => s.startsWith(cookie + '='))
    ?.slice(cookie.length + 1)
  if ((await digest(browser)) !== row.browser || !(await store.take(id, 'approved')))
    return empty(403)
  const code = secret(),
    callback = new URL(row.redirect)
  await store.remember(code, { ...row, phase: 'code' })
  callback.searchParams.set('code', code)
  if (row.state) callback.searchParams.set('state', row.state)
  return empty(303, {
    Location: callback.href,
    'Set-Cookie': `${cookie}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`,
  })
}

async function deviceCall(request, path, store) {
  const data = await body(request)
  const device = await digest(data?.device)
  const granted =
    device &&
    (await store.one('SELECT 1 AS ok FROM grants WHERE device=? AND until>?', device, store.now()))
  if (!granted) {
    const paired =
      device &&
      (await store.one(
        'SELECT key FROM pending WHERE device=? AND deadline>?',
        device,
        store.now(),
      ))
    if (!paired) return empty(401)
    if (path !== 'revoke') return json({}, 202)
    await store.run('DELETE FROM pending WHERE device=?', device)
    return json({})
  }
  if (path === 'check') return json({})
  if (path === 'revoke') {
    await store.revoke(device)
    return json({})
  }
  if (path === 'pull') {
    await store.run('DELETE FROM inbox WHERE until<=?', store.now())
    const { results } = await store.db
      .prepare('SELECT job,sealed FROM inbox WHERE device=? ORDER BY rowid LIMIT ?')
      .bind(device, pullLimit)
      .all()
    const jobs = []
    let bytes = 0
    for (const job of results) {
      bytes += job.sealed.length
      if (jobs.length > 0 && bytes > pullBytes) break
      jobs.push(job)
    }
    const { waiting } = await store.one(
      'SELECT count(*) AS waiting FROM inbox WHERE device=?',
      device,
    )
    return json({ jobs, waiting })
  }
  if (path === 'ack') {
    const jobs = data.jobs
    if (
      !Array.isArray(jobs) ||
      jobs.length > pullLimit ||
      !jobs.every((job) => typeof job === 'string' && /^[\w-]{43}$/.test(job))
    )
      return empty(400)
    await store.db.batch(
      jobs.map((job) =>
        store.db.prepare('DELETE FROM inbox WHERE device=? AND job=?').bind(device, job),
      ),
    )
    return json({})
  }
  return empty(404)
}

async function mcp(request, settings, store) {
  if (request.method !== 'POST') return empty(405, { Allow: 'POST' })
  const auth = request.headers.get('Authorization') ?? ''
  const key = auth.startsWith('Bearer ') ? await digest(auth.slice(7)) : ''
  const grant =
    key &&
    (await store.one(
      'SELECT device,seal FROM grants WHERE access=? AND expires>?',
      key,
      store.now(),
    ))
  if (!grant)
    return json({ error: 'invalid_token', error_description: 'E_ACCESS' }, 401, {
      'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${settings.origin}/.well-known/oauth-protected-resource/mcp"`,
    })
  if (Number(request.headers.get('Content-Length') ?? 0) > bodyLimit) return empty(413)
  const server = captureServer(async (article) => {
    const source = canonicalSource(article.url)
    const marker = await hash(source)
    await store.run('DELETE FROM inbox WHERE until<=?', store.now())
    if (
      await store.one('SELECT 1 AS ok FROM inbox WHERE device=? AND marker=?', grant.device, marker)
    )
      return { status: 'queued' }
    const { count } = await store.one(
      'SELECT count(*) AS count FROM inbox WHERE device=?',
      grant.device,
    )
    if (count >= queueLimit) throw new Error('E_INBOX_FULL')
    const sealed = await seal(
      grant.seal,
      JSON.stringify({
        key: marker,
        title: article.title,
        markdown: articleBody(article, source, marker),
      }),
    )
    await store.run(
      'INSERT OR IGNORE INTO inbox VALUES (?,?,?,?,?)',
      secret(),
      grant.device,
      marker,
      sealed,
      store.now() + kept,
    )
    return { status: 'queued' }
  })
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  const response = await transport.handleRequest(request)
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value)
  return new Response(response.body, { status: response.status, headers })
}

async function route(request, env) {
  const settings = config(env)
  const store = { ...inbox(env.DB), db: env.DB }
  const url = new URL(request.url)
  const path = url.pathname
  const { resource, server } = metadata(settings)
  if (request.method === 'GET' && path.startsWith('/.well-known/oauth-protected-resource'))
    return json(resource)
  if (request.method === 'GET' && path === '/.well-known/oauth-authorization-server')
    return json(server)
  if (path === '/authorize' && ['GET', 'POST'].includes(request.method))
    return authorize(request, url, settings, store, env)
  if (path === '/token' && request.method === 'POST') return token(request, settings, store)
  if (path === '/revoke' && request.method === 'POST') {
    const form = await body(request, true)
    const key = await digest(form.token)
    const row =
      key && (await store.one('SELECT device FROM grants WHERE access=? OR refresh=?', key, key))
    if (row) await store.revoke(row.device)
    return json({})
  }
  if (path === '/device/approve' && request.method === 'POST') return approve(request, store, env)
  const done = /^\/finish\/([\w-]{43})$/.exec(path)
  if (done && request.method === 'GET') return finish(request, done[1], store)
  const call = /^\/device\/(check|revoke|pull|ack)$/.exec(path)
  if (call && request.method === 'POST') return deviceCall(request, call[1], store)
  if (path === '/mcp') return mcp(request, settings, store)
  return empty(404)
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env)
    } catch (error) {
      if (error instanceof Refusal)
        return error.oauth
          ? json({ error: error.oauth, error_description: error.message }, error.status)
          : json({ error: error.message }, error.status)
      console.error('E_GATEWAY', error instanceof Error ? error.message : 'unknown')
      return json({ error: 'E_GATEWAY_REQUEST' }, 500)
    }
  },
  async scheduled(_event, env) {
    await inbox(env.DB).expire()
  },
}
