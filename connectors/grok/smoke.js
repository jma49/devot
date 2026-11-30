// Live acceptance against a running connector and a separate installed Devot bridge.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { openDevot } from './devot.js'

const [endpoint, input] = process.argv.slice(2)
if (!endpoint || !input || !process.env.DEVOT_INBOX_TOKEN) {
  throw new Error('Supply an HTTPS endpoint, an article JSON file and DEVOT_INBOX_TOKEN.')
}
const url = new URL(endpoint)
assert.equal(url.protocol, 'https:')
const article = JSON.parse(readFileSync(input, 'utf8'))
const client = new Client({ name: 'Reading inbox acceptance', version: '1' })
try {
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + process.env.DEVOT_INBOX_TOKEN },
      },
    }),
  )
  assert.deepEqual(
    (await client.listTools()).tools.map((tool) => tool.name),
    ['save_article'],
  )
  const capture = async () => {
    const result = await client.callTool({ name: 'save_article', arguments: article })
    if (result.isError) throw new Error(result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const first = await capture()
  assert.deepEqual(await capture(), { status: 'already_collected', id: first.id })
  const reader = await openDevot()
  try {
    const { results } = await reader.call('search_notes', { query: article.title })
    assert.ok(results.some((item) => item.id === first.id))
    const note = await reader.call('read_note', { id: first.id })
    assert.ok(note.markdown.includes(article.postUrl))
    console.log('Verified HTTPS capture, duplicate receipt and independent MCP retrieval:', note.id)
  } finally {
    await reader.close()
  }
} finally {
  await client.close()
}
