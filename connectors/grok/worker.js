import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { articleBody, canonicalSource } from './article.js'
import { seal, toBase64url, usableSealKey } from './seal.js'
import { captureServer } from './tool.js'
import { STYLE } from '../../licence/src/assets.ts'
import { doveSvg } from '../../licence/src/brand.ts'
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
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
}

const secret = () => toBase64url(crypto.getRandomValues(new Uint8Array(32)))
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

const stylesheet = '/assets/grok.css'
// Devot's branded page style, plus the list of what a connection may do.
const pageStyle = `${STYLE}
.points{margin:1.75rem 0;padding:0;border:1px solid var(--color-line-separator);border-radius:12px;background:var(--color-fill-card);list-style:none}
.points li{position:relative;padding:.875rem 1.125rem .875rem 2.5rem}
.points li+li{border-top:1px solid var(--color-line-separator)}
.points li::before{content:'';position:absolute;top:1.4rem;left:1.125rem;width:.4375rem;height:.4375rem;border-radius:50%;background:var(--brand)}
.points li:last-child::before{background:var(--color-text-secondary)}`

const localized = (request) =>
  /^zh\b/i.test(request.headers.get('Accept-Language') ?? '')
    ? { lang: 'zh-Hans', text: translated }
    : { lang: 'en', text: messages }

function page({ lang }, title, content, status = 200, headers = {}) {
  const html =
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">' +
    `<title>${escapeHtml(title)} - Devot</title><link rel="stylesheet" href="${stylesheet}"></head><body>` +
    `<header class="bar"><span class="brand">${doveSvg(28)}<span>Devot</span></span></header>` +
    `<main><h1>${escapeHtml(title)}</h1>${content}</main>` +
    '<footer class="foot"><a href="https://devot.online">devot.online</a></footer></body></html>'
  return new Response(html, {
    status,
    headers: { ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8', ...headers },
  })
}

const expired = (request) => {
  const view = localized(request)
  return page(
    view,
    view.text['integrations.grokExpiredTitle'],
    `<p class="lead">${escapeHtml(view.text['integrations.grokExpiredBody'])}</p>`,
    403,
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

/** Reads a request body, refusing it once it passes the limit, whatever its Content-Length says. */
async function readBody(request) {
  if (Number(request.headers.get('Content-Length') ?? 0) > bodyLimit)
    throw new Refusal(413, 'E_GATEWAY_REQUEST')
  const parts = []
  let size = 0
  if (request.body)
    for await (const part of request.body) {
      size += part.byteLength
      if (size > bodyLimit) throw new Refusal(413, 'E_GATEWAY_REQUEST')
      parts.push(part)
    }
  const out = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

async function body(request, form) {
  const text = new TextDecoder().decode(await readBody(request))
  try {
    if (form) return Object.fromEntries(new URLSearchParams(text))
    return JSON.parse(text)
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
    async begin(key, entry) {
      const at = now()
      const [, started] = await db.batch([
        db.prepare('DELETE FROM pending WHERE deadline<=?').bind(at),
        db
          .prepare(
            'INSERT INTO pending SELECT ?,?,NULL,?,? WHERE (SELECT count(*) FROM pending) < ?',
          )
          .bind(await hash(key), entry.phase, JSON.stringify(entry), at + pairing, pendingLimit),
      ])
      if (started.meta.changes !== 1) throw new Refusal(503, 'E_BUSY')
    },
    /**
     * Moves a pairing to its next step once, under its first deadline: a second use, or one past
     * that deadline, moves nothing, and a failed write leaves the step where it was.
     */
    async advance(key, phase, next, entry) {
      const id = await digest(key)
      if (!id) return false
      const [moved] = await db.batch([
        db
          .prepare(
            'INSERT INTO pending SELECT ?,?,?,?,deadline FROM pending WHERE key=? AND phase=? AND deadline>?',
          )
          .bind(
            await hash(next),
            entry.phase,
            entry.device,
            JSON.stringify(entry),
            id,
            phase,
            now(),
          ),
        db.prepare('DELETE FROM pending WHERE key=? AND phase=?').bind(id, phase),
      ])
      return moved.meta.changes === 1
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
    /**
     * Issues tokens for a code that is still pending, or rotates a refresh token that is still
     * current, in one write; a code a revoke removed, or a refresh token another request rotated
     * first, issues nothing.
     */
    async issue(grant) {
      const access = secret(),
        refresh = secret(),
        at = now()
      const tokens = [await hash(access), await hash(refresh), at + 15 * minute, at + month]
      const writes =
        'code' in grant
          ? [
              db
                .prepare(
                  'INSERT INTO grants SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM pending WHERE key=? AND phase=? AND device=? AND deadline>?)',
                )
                .bind(grant.device, ...tokens, grant.seal, grant.code, 'code', grant.device, at),
              db.prepare('DELETE FROM pending WHERE key=? AND phase=?').bind(grant.code, 'code'),
            ]
          : [
              db
                .prepare(
                  'INSERT INTO used_refresh SELECT refresh,device,until FROM grants WHERE refresh=? AND until>?',
                )
                .bind(grant.refresh, at),
              db
                .prepare(
                  'UPDATE grants SET access=?,refresh=?,expires=?,until=? WHERE refresh=? AND until>?',
                )
                .bind(...tokens, grant.refresh, at),
            ]
      const [issued] = await db.batch(writes)
      if (issued.meta.changes !== 1) return null
      return {
        token_type: 'Bearer',
        access_token: access,
        refresh_token: refresh,
        scope,
        expires_in: 900,
      }
    },
    revoke: (device) =>
      db.batch([
        db.prepare('DELETE FROM pending WHERE device=?').bind(device),
        db.prepare('DELETE FROM grants WHERE device=?').bind(device),
      ]),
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
  if (!settings.redirects.includes(redirect)) {
    // Shown so the publisher can register the callback Grok uses; a redirect URI is not a secret.
    const view = localized(request)
    return page(
      view,
      view.text['integrations.grokRedirectTitle'],
      `<p class="lead">${escapeHtml(view.text['integrations.grokRedirectBody'])}</p>` +
        `<p class="label">E_REDIRECT</p><pre class="key">${escapeHtml(String(redirect))}</pre>`,
      400,
    )
  }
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
  await store.begin(ticket, {
    phase: 'requested',
    browser: await hash(browser),
    challenge: params.code_challenge,
    redirect,
    state: params.state ?? null,
  })
  const view = localized(request)
  const { text } = view
  const points = ['grokPageAdds', 'grokPageSealed', 'grokPageNotes']
    .map((key) => `<li>${escapeHtml(text[`integrations.${key}`])}</li>`)
    .join('')
  return page(
    view,
    text['integrations.grokPageTitle'],
    `<p class="lead">${escapeHtml(text['integrations.grokBrowserHint'])}</p>` +
      `<ul class="points">${points}</ul>` +
      `<div class="actions"><a class="button primary" href="${settings.scheme}://grok/${ticket}">${escapeHtml(text['integrations.grokOpen'])}</a></div>` +
      `<p class="status">${escapeHtml(text['integrations.grokPageNext'])}</p>`,
    200,
    { 'Set-Cookie': `${cookie}=${browser}; Max-Age=300; Path=/; Secure; HttpOnly; SameSite=Lax` },
  )
}

async function token(request, settings, store) {
  const form = await body(request, true)
  if (form.client_id !== client) throw oauthError('invalid_client', 'E_CLIENT')
  if (form.resource && form.resource !== settings.resource)
    throw oauthError('invalid_target', 'E_RESOURCE')
  if (form.grant_type === 'authorization_code') {
    const row = await store.peek(form.code, 'code')
    const issued =
      row &&
      form.redirect_uri === row.redirect &&
      typeof form.code_verifier === 'string' &&
      (await challengeMatches(form.code_verifier, row.challenge)) &&
      (await store.issue({ code: await digest(form.code), device: row.device, seal: row.seal }))
    if (!issued) throw oauthError('invalid_grant', 'E_GRANT_INVALID')
    return json(issued)
  }
  if (form.grant_type === 'refresh_token') {
    if ((form.scope ?? '').split(' ').some((s) => s && s !== scope))
      throw oauthError('invalid_scope', 'E_REFRESH')
    const key = await digest(form.refresh_token)
    const issued = key && (await store.issue({ refresh: key }))
    if (issued) return json(issued)
    // A rotated token used again means two holders: revoke the grant for both.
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
  throw oauthError('unsupported_grant_type', 'E_GRANT_INVALID')
}

async function challengeMatches(verifier, challenge) {
  if (!/^[\w.~-]{43,128}$/.test(verifier)) return false
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  )
  return toBase64url(bytes) === challenge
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
  const device = secret(),
    completion = secret()
  const entry = { ...row, phase: 'approved', device: await hash(device), seal: key }
  if (!(await store.advance(ticket, 'requested', completion, entry))) return empty(403)
  return json({ device, finish: completion })
}

async function finish(request, id, store) {
  const row = await store.peek(id, 'approved')
  if (!row) return expired(request)
  const browser = (request.headers.get('Cookie') ?? '')
    .split(/;\s*/)
    .find((s) => s.startsWith(cookie + '='))
    ?.slice(cookie.length + 1)
  const code = secret(),
    callback = new URL(row.redirect)
  if (
    (await digest(browser)) !== row.browser ||
    !(await store.advance(id, 'approved', code, { ...row, phase: 'code' }))
  )
    return expired(request)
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
  if (!device) return empty(401)
  const at = store.now()
  const [granted, paired] = (
    await store.db.batch([
      store.db.prepare('SELECT 1 FROM grants WHERE device=? AND until>?').bind(device, at),
      store.db.prepare('SELECT 1 FROM pending WHERE device=? AND deadline>?').bind(device, at),
    ])
  ).map(({ results }) => results.length > 0)
  if (!granted && !paired) return empty(401)
  if (path === 'revoke') {
    await store.revoke(device)
    return json({})
  }
  if (!granted) return json({}, 202)
  if (path === 'check') return json({})
  if (path === 'pull') {
    const [, waitingPage, count] = await store.db.batch([
      store.db.prepare('DELETE FROM inbox WHERE until<=?').bind(at),
      store.db
        .prepare('SELECT job,sealed FROM inbox WHERE device=? ORDER BY rowid LIMIT ?')
        .bind(device, pullLimit),
      store.db.prepare('SELECT count(*) AS waiting FROM inbox WHERE device=?').bind(device),
    ])
    const jobs = []
    let bytes = 0
    for (const job of waitingPage.results) {
      bytes += job.sealed.length
      if (jobs.length > 0 && bytes > pullBytes) break
      jobs.push(job)
    }
    return json({ jobs, waiting: count.results[0].waiting })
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
  const key = await digest(/^Bearer +(\S+)$/i.exec(auth)?.[1])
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
  const read = new Request(request.url, {
    method: 'POST',
    headers: request.headers,
    body: await readBody(request),
  })
  const server = captureServer(async (article) => {
    const source = canonicalSource(article.url)
    const marker = await hash(source)
    const waiting = () =>
      store.one('SELECT 1 AS ok FROM inbox WHERE device=? AND marker=?', grant.device, marker)
    await store.run('DELETE FROM inbox WHERE until<=?', store.now())
    if (await waiting()) return { status: 'queued' }
    const sealed = await seal(
      grant.seal,
      JSON.stringify({
        key: marker,
        title: article.title,
        markdown: articleBody(article, source, marker),
      }),
    )
    const at = store.now()
    const [, admitted, after] = await store.db.batch([
      store.db.prepare('DELETE FROM inbox WHERE device=? AND until<=?').bind(grant.device, at),
      store.db
        .prepare(
          'INSERT OR IGNORE INTO inbox SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM grants WHERE device=?) AND (SELECT count(*) FROM inbox WHERE device=?) < ?',
        )
        .bind(
          secret(),
          grant.device,
          marker,
          sealed,
          at + kept,
          grant.device,
          grant.device,
          queueLimit,
        ),
      store.db
        .prepare(
          'SELECT EXISTS (SELECT 1 FROM grants WHERE device=?) AS granted, EXISTS (SELECT 1 FROM inbox WHERE device=? AND marker=?) AS stored',
        )
        .bind(grant.device, grant.device, marker),
    ])
    const { granted, stored } = after.results[0]
    if (!granted) throw new Error('E_ACCESS')
    if (admitted.meta.changes !== 1 && !stored) throw new Error('E_INBOX_FULL')
    return { status: 'queued' }
  })
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  const response = await transport.handleRequest(read)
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
  if (request.method === 'GET' && path === stylesheet)
    return new Response(pageStyle, {
      headers: {
        ...securityHeaders,
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    })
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
