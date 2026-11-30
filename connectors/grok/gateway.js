import { createHash, randomBytes } from 'node:crypto'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import {
  mcpAuthRouter,
  getOAuthProtectedResourceMetadataUrl,
} from '@modelcontextprotocol/sdk/server/auth/router.js'
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js'
import {
  InvalidGrantError,
  InvalidTokenError,
  InvalidRequestError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js'
import { mountCapture } from './server.js'
import { canonicalSource, articleBody } from './inbox.js'
import { usableSealKey, seal } from './seal.js'
import { messages } from '../../src/renderer/src/i18n/en/integrations.ts'
import { messages as translated } from '../../src/renderer/src/i18n/zh-Hans/integrations.ts'

const secret = () => randomBytes(32).toString('base64url')
const hash = (s) => createHash('sha256').update(s).digest('hex')
const digest = (s) => (typeof s === 'string' && /^[\w-]{43}$/.test(s) ? hash(s) : '')
const scope = 'article:save'
const minute = 60_000
const month = 30 * 24 * 60 * minute
const cookie = '__Host-devot-grok'
// Sealed articles wait this long for their Mac, and a Mac holds at most this many.
const kept = 7 * 24 * 60 * minute
const queueLimit = 200
const pullLimit = 20
// One pull stays well below the Mac's response cap (1 MiB); a larger article goes out alone.
const pullBytes = 256 * 1024

export function gateway({ db, origin, redirect, scheme = 'devot' }) {
  const issuer = new URL(origin)
  if (
    issuer.protocol !== 'https:' ||
    issuer.origin !== origin ||
    new URL(redirect).protocol !== 'https:' ||
    !['devot', 'devot-dev'].includes(scheme)
  )
    throw new Error('E_GATEWAY_CONFIG')
  const resource = new URL('/mcp', issuer)
  const client = {
    client_id: 'grok-bot',
    redirect_uris: [redirect],
    token_endpoint_auth_method: 'none',
    scope,
  }
  const app = createMcpExpressApp({
    allowedHosts: [issuer.hostname, '127.0.0.1'],
  })
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
    })
    next()
  })
  // Grants from before sealing have no key to seal to: drop them, and Grok and the Mac pair again.
  if (
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='grants'").get() &&
    !db.prepare("SELECT 1 FROM pragma_table_info('grants') WHERE name='seal'").get()
  )
    db.exec('DROP TABLE IF EXISTS used_refresh; DROP TABLE grants')
  db.exec(
    'CREATE TABLE IF NOT EXISTS grants (device TEXT PRIMARY KEY, access TEXT UNIQUE, refresh TEXT UNIQUE, expires INTEGER NOT NULL, until INTEGER NOT NULL, seal TEXT NOT NULL) STRICT',
  )
  const pending = new Map()
  db.exec(
    'PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS used_refresh (token TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES grants(device) ON DELETE CASCADE, until INTEGER NOT NULL) STRICT',
  )
  db.exec(
    'CREATE TABLE IF NOT EXISTS inbox (job TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES grants(device) ON DELETE CASCADE, marker TEXT NOT NULL, sealed TEXT NOT NULL, until INTEGER NOT NULL, UNIQUE (device, marker)) STRICT',
  )
  const expire = () => db.prepare('DELETE FROM inbox WHERE until<=?').run(Date.now())
  expire()
  setInterval(expire, 60 * minute).unref()
  function remember(key, entry) {
    for (const [id, item] of pending) if (item.deadline <= Date.now()) pending.delete(id)
    if (pending.size >= 1024) throw new InvalidRequestError('E_BUSY')
    pending.set(digest(key), {
      ...entry,
      deadline: entry.deadline ?? Date.now() + 5 * minute,
    })
  }
  function lookup(key, phase) {
    const row = pending.get(digest(key))
    if (!row || row.phase !== phase || row.deadline <= Date.now())
      throw new InvalidGrantError('E_GRANT_INVALID')
    return row
  }
  /** A new grant takes the Mac's sealing key; a refresh keeps the one it has. */
  function issue(device, sealKey) {
    const access = secret(),
      refresh = secret(),
      now = Date.now()
    db.prepare('DELETE FROM grants WHERE until <= ?').run(now)
    const tokens = [hash(access), hash(refresh), now + 15 * minute, now + month]
    if (sealKey)
      db.prepare('INSERT OR REPLACE INTO grants VALUES (?,?,?,?,?,?)').run(
        device,
        ...tokens,
        sealKey,
      )
    else if (
      db
        .prepare('UPDATE grants SET access=?,refresh=?,expires=?,until=? WHERE device=?')
        .run(...tokens, device).changes === 0
    )
      throw new InvalidGrantError('E_REFRESH')
    return {
      token_type: 'Bearer',
      access_token: access,
      refresh_token: refresh,
      scope,
      expires_in: 900,
    }
  }
  const checkResource = (r) => {
    if (r && r.href !== resource.href) throw new InvalidGrantError('E_RESOURCE')
  }
  function revoke(device) {
    db.prepare('DELETE FROM grants WHERE device=?').run(device)
  }
  const provider = {
    clientsStore: {
      getClient: (id) => (id === client.client_id ? client : undefined),
    },
    authorize(_client, params, res) {
      checkResource(params.resource)
      if (
        params.redirectUri !== redirect ||
        !digest(params.codeChallenge) ||
        params.scopes?.some((s) => s !== scope)
      )
        throw new InvalidRequestError('E_GRANT_INVALID')
      const ticket = secret(),
        browser = secret()
      remember(ticket, { phase: 'requested', browser: hash(browser), params })
      res.cookie(cookie, browser, {
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: 5 * minute,
      })
      const text = res.req.acceptsLanguages('en', 'zh-Hans', 'zh-CN', 'zh')?.startsWith?.('zh')
        ? translated
        : messages
      res
        .type('html')
        .send(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Devot</title><h1>Devot</h1><p>${text['integrations.grokBrowserHint']}</p><a href="${scheme}://grok/${ticket}">${text['integrations.grokOpen']}</a>`,
        )
    },
    challengeForAuthorizationCode(_client, code) {
      return lookup(code, 'code').params.codeChallenge
    },
    exchangeAuthorizationCode(_client, code, _verifier, uri, r) {
      checkResource(r)
      const row = lookup(code, 'code')
      if (uri !== redirect) throw new InvalidGrantError('E_REDIRECT')
      pending.delete(digest(code))
      return issue(row.device, row.seal)
    },
    exchangeRefreshToken(_client, token, scopes, r) {
      checkResource(r)
      if (scopes?.some((s) => s !== scope)) throw new InvalidGrantError('E_REFRESH')
      const key = digest(token),
        now = Date.now()
      const row = db
        .prepare('SELECT device,until FROM grants WHERE refresh=? AND until>?')
        .get(key, now)
      if (!row) {
        const replay = db
          .prepare('SELECT device FROM used_refresh WHERE token=? AND until>?')
          .get(key, now)
        if (replay) revoke(replay.device)
        throw new InvalidGrantError('E_REFRESH')
      }
      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare('DELETE FROM used_refresh WHERE until<=?').run(now)
        db.prepare('INSERT INTO used_refresh VALUES(?,?,?)').run(key, row.device, row.until)
        const result = issue(row.device)
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    verifyAccessToken(token) {
      const row = db
        .prepare('SELECT device,expires FROM grants WHERE access=? AND expires>?')
        .get(digest(token), Date.now())
      if (!row) throw new InvalidTokenError('E_ACCESS')
      return {
        clientId: client.client_id,
        token,
        scopes: [scope],
        resource,
        expiresAt: row.expires / 1000,
        extra: { device: row.device },
      }
    },
    revokeToken(_client, { token }) {
      const key = digest(token)
      const row = db.prepare('SELECT device FROM grants WHERE access=? OR refresh=?').get(key, key)
      if (row) revoke(row.device)
    },
  }
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: issuer,
      resourceServerUrl: resource,
      scopesSupported: [scope],
    }),
  )
  app.post('/device/approve', (req, res) => {
    const ticket = req.body?.ticket,
      sealKey = req.body?.key
    let row
    try {
      row = lookup(ticket, 'requested')
    } catch {
      return res.sendStatus(403)
    }
    if (!usableSealKey(sealKey)) return res.sendStatus(400)
    const device = secret(),
      finish = secret()
    pending.delete(digest(ticket))
    remember(finish, {
      ...row,
      phase: 'approved',
      device: hash(device),
      seal: sealKey,
    })
    return res.json({ device, finish })
  })
  app.get('/finish/:finish', (req, res) => {
    let row
    try {
      row = lookup(req.params.finish, 'approved')
    } catch {
      return res.sendStatus(403)
    }
    const browser = req.headers.cookie
      ?.split(/;\s*/)
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    if (digest(browser) !== row.browser) return res.sendStatus(403)
    pending.delete(digest(req.params.finish))
    const code = secret(),
      callback = new URL(redirect)
    remember(code, { ...row, phase: 'code' })
    callback.searchParams.set('code', code)
    if (row.params.state) callback.searchParams.set('state', row.params.state)
    res.clearCookie(cookie, { secure: true, path: '/' }).redirect(303, callback.href)
  })
  app.use('/device', (req, res, next) => {
    const key = digest(req.body?.device)
    if (!db.prepare('SELECT 1 FROM grants WHERE device=? AND until>?').get(key, Date.now())) {
      for (const [id, row] of pending)
        if (row.device === key && row.deadline > Date.now()) {
          if (req.path === '/revoke') {
            pending.delete(id)
            return res.json({})
          }
          return res.status(202).json({})
        }
      return res.sendStatus(401)
    }
    res.locals.device = key
    next()
  })
  app.post('/device/check', (_req, res) => res.json({}))
  app.post('/device/revoke', (_req, res) => {
    revoke(res.locals.device)
    res.json({})
  })
  app.post('/device/pull', (_req, res) => {
    const device = res.locals.device
    expire()
    const jobs = []
    let bytes = 0
    for (const job of db
      .prepare('SELECT job,sealed FROM inbox WHERE device=? ORDER BY rowid LIMIT ?')
      .iterate(device, pullLimit)) {
      bytes += job.sealed.length
      if (jobs.length > 0 && bytes > pullBytes) break
      jobs.push(job)
    }
    const { waiting } = db
      .prepare('SELECT count(*) AS waiting FROM inbox WHERE device=?')
      .get(device)
    res.json({ jobs, waiting })
  })
  app.post('/device/ack', (req, res) => {
    const jobs = req.body?.jobs
    if (
      !Array.isArray(jobs) ||
      jobs.length > pullLimit ||
      !jobs.every((job) => typeof job === 'string' && /^[\w-]{43}$/.test(job))
    )
      return res.sendStatus(400)
    const remove = db.prepare('DELETE FROM inbox WHERE device=? AND job=?')
    for (const job of jobs) remove.run(res.locals.device, job)
    res.json({})
  })
  app.use(
    '/mcp',
    requireBearerAuth({
      verifier: provider,
      requiredScopes: [scope],
      expectedResource: resource,
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
    }),
  )
  mountCapture(app, (req) => (article) => {
    const device = req.auth.extra.device,
      now = Date.now()
    const grant = db.prepare('SELECT seal FROM grants WHERE device=? AND until>?').get(device, now)
    if (!grant) throw new Error('E_ACCESS')
    const source = canonicalSource(article.url),
      marker = hash(source)
    expire()
    if (db.prepare('SELECT 1 FROM inbox WHERE device=? AND marker=?').get(device, marker))
      return { status: 'queued' }
    const { count } = db.prepare('SELECT count(*) AS count FROM inbox WHERE device=?').get(device)
    if (count >= queueLimit) throw new Error('E_INBOX_FULL')
    const sealed = seal(
      grant.seal,
      JSON.stringify({
        key: marker,
        title: article.title,
        markdown: articleBody(article, source, marker),
      }),
    )
    db.prepare('INSERT INTO inbox VALUES (?,?,?,?,?)').run(
      secret(),
      device,
      marker,
      sealed,
      now + kept,
    )
    return { status: 'queued' }
  })
  app.use((_err, _req, res, _next) => res.status(400).json({ error: 'E_GATEWAY_REQUEST' }))
  return app
}
