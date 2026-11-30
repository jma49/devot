import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { DatabaseSync } from 'node:sqlite'
import { openDevot } from './devot.js'
import { readingInbox, recoverMissing } from './inbox.js'
import { startServer } from './server.js'

function quickTunnel(port) {
  const child = spawn(
    'cloudflared',
    [
      'tunnel',
      '--no-autoupdate',
      '--http-host-header',
      'localhost',
      '--url',
      'http://127.0.0.1:' + port,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const ready = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () =>
      reject(new Error('Quick Tunnel closed. Check the network or use a named HTTPS tunnel.')),
    )
    const lines = createInterface({ input: child.stderr })
    lines.on('line', (line) => {
      const url = line.match(/https:\/\/[\w-]+\.trycloudflare\.com\b/)
      if (url) resolve(url[0] + '/mcp')
    })
  })
  return { process: child, ready }
}

async function main() {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  let devot, listener, tunnel, receipts
  const close = async () => {
    terminal.close()
    tunnel?.process.kill()
    if (listener?.listening) await new Promise((resolve) => listener.close(resolve))
    await devot?.close()
    receipts?.close()
  }
  try {
    devot = await openDevot()
    const { notebooks } = await devot.call('list_notebooks', {})
    let book = notebooks.find((b) => b.id === process.env.DEVOT_INBOX_ID)
    if (process.env.DEVOT_INBOX_ID && !book)
      throw new Error('Selected notebook is unavailable in Devot.')
    if (!book) {
      console.log('Choose the notebook Grok can add articles to:')
      notebooks.forEach((b, index) => console.log(index + 1, b.name))
      const index = await terminal.question('Notebook number (or + to create X Reading): ')
      book =
        index === '+'
          ? await devot.call('create_notebook', { name: 'X Reading' })
          : notebooks[Number(index) - 1]
      if (!book) throw new Error('Select an AI-enabled notebook or enter +.')
    }
    const folder = join(homedir(), 'Library/Application Support/Devot Reading Inbox')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    receipts = new DatabaseSync(join(folder, 'receipts.sqlite'))
    if (process.argv[2] === '--recover') {
      if (!process.stdin.isTTY || !process.argv[3])
        throw new Error('Recovery needs a local terminal and the original article URL.')
      const released = await recoverMissing(
        receipts,
        book.id,
        process.argv[3],
        devot.call,
        async () => {
          return (
            (await terminal.question(
              'After stopping other connectors, restarting Devot and checking all notebooks and Trash for the missing note, type RETRY to release this delivery: ',
            )) === 'RETRY'
          )
        },
      )
      console.log(
        released
          ? 'Reservation released. Restart the connector to submit the article again.'
          : 'Reservation unchanged.',
      )
      return
    }
    const token = process.env.DEVOT_INBOX_TOKEN || randomBytes(32).toString('base64url')
    const capture = readingInbox(receipts, book.id, devot.call)
    listener = await startServer({
      token,
      capture,
      port: Number(process.env.DEVOT_INBOX_PORT ?? 27485),
    })
    let url = process.env.DEVOT_INBOX_URL
    if (!url) {
      tunnel = quickTunnel(listener.address().port)
      url = await tunnel.ready
    }
    const endpoint = new URL(url)
    if (endpoint.protocol !== 'https:') throw new Error('The public connector URL must use HTTPS.')
    console.log('Waiting for the HTTPS endpoint...')
    const started = Date.now()
    while (true) {
      const probe = await fetch(endpoint, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      }).catch(() => null)
      await probe?.body?.cancel()
      if (probe?.status === 401 && probe.headers.get('www-authenticate') === 'Bearer') break
      if (Date.now() - started > 120000)
        throw new Error(
          'The public tunnel could not reach the inbox. Check the tunnel and its Host header.',
        )
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    console.log('Grok Bot → Connect apps → Add a custom connector → Remote HTTPS')
    console.log('Name: Devot Reading Inbox\nServer URL:', url)
    if (!process.env.DEVOT_INBOX_TOKEN) {
      if (process.stdin.isTTY) {
        spawnSync('/usr/bin/pbcopy', { input: url })
        spawnSync('/usr/bin/open', ['-a', 'Grok Bot'])
        await terminal.question(
          'Server URL copied. Paste it into Grok Bot, then press Return here to copy the authorization value. ',
        )
      }
      const copied = spawnSync('/usr/bin/pbcopy', { input: 'Bearer ' + token })
      if (copied.status !== 0) throw new Error('Could not copy the authorization header.')
      console.log(
        'Add header Authorization and paste the value from your clipboard, then choose Add plugin.',
      )
    } else {
      console.log('Use the Authorization header with Bearer and the configured connector token.')
    }
    console.log(
      'Collecting into %s while this process is running. Press Ctrl-C to disconnect.',
      book.name,
    )
    await new Promise((resolve) => {
      terminal.once('SIGINT', resolve)
      process.once('SIGINT', resolve)
      process.once('SIGTERM', resolve)
      tunnel?.process.once('exit', resolve)
    })
  } finally {
    await close()
  }
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
