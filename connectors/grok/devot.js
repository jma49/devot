import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export function toolValue(result) {
  const text = result.content?.[0]?.text
  if (typeof text !== 'string') throw new Error('E_MCP_RESULT')
  if (result.isError) throw new Error(text)
  return JSON.parse(text)
}

export async function openDevot() {
  const client = new Client({ name: 'Grok Bot', version: '1' })
  const launcher = fileURLToPath(new URL('../../src-tauri/mcp/devot-mcp.sh', import.meta.url))
  await client.connect(
    new StdioClientTransport({
      command: '/bin/sh',
      args: [launcher],
      stderr: 'ignore',
    }),
  )
  return {
    close: () => client.close(),
    async call(name, args) {
      const result = await client.callTool({ name, arguments: args })
      return toolValue(result)
    },
  }
}
