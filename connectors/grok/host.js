import { DatabaseSync } from 'node:sqlite'
import { gateway } from './gateway.js'

const {
  DEVOT_GATEWAY_ORIGIN: origin,
  GROK_REDIRECT_URI: redirect,
  DEVOT_GRANTS_DB: file,
} = process.env
if (!origin || !redirect || !file) throw new Error('E_GATEWAY_CONFIG')
process.umask(0o077)
gateway({
  db: new DatabaseSync(file),
  origin,
  redirect,
  scheme: process.env.DEVOT_LINK_SCHEME,
}).listen(Number(process.env.PORT ?? 27486), '127.0.0.1')
